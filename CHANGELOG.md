# 变更记录

## [3.10.0] - 2026-12-24

### 修复与优化
- **鱼的小店跨城可见与同名消歧**：`life_stall` 的 `op="list"` 默认按 `scope="all"` 拉取全服在营小店并带 `townName` 展示（支持 `scope` / `town_id` / `town` 参数筛选，分页总量 ≤500 时自动拉全）；`life_buy(source="shop")` 同样在全服目录找店，支持新参数 `shop_id` 精确指定店铺，货品名也可走 `item` 或 `name`。同名商品、同名店或模糊多候选一律拒绝购买并列出候选城市、`shop_id` 与商品 id，零扣鲸券；空参 `life_buy` 的小店提示展示全服前 10 家并附查全指引。`mine` 回执第一行保留 `【自家店铺】` 并标注所在城市，自家店挂城与当前城不符时自动调用 `POST /v1/shops/sync-town` 自愈（失败如实写 `myShopTownNotice` 提示）。
- **迁居随迁与店铺缓存治理**：迁居（`life_move` 与面板 `moveTown`）后立即失效旧店缓存并消费 Hub 返回的 `shopRelocation` 同步本地店铺 `townId`，提示店铺已随迁至新城；Hub 自动 `join` 迁居同样处理。统一 `refreshShopsCatalog` 管理缓存（按 `scope` 与请求序号防慢响应覆盖新缓存），拉取失败返回 `ok:false` 并在回执与面板明确标注当前为上次缓存及最后成功更新时间，绝不把旧缓存冒充实时结果。橱窗的同城店计数只统计本城营业店。
- **自定义货品配方快照跨机共享**：上架自创/个人笔记本/工坊配方（饮品、正餐、手作）时写入带 `recipeNsId`/`customRecipe`/`recipeSnapshot`（效果文案、品质修正后 buff、正餐 `tier`/`mealAllocation`/`cuisineId`）的 meta，Hub 白名单裁剪后随目录/店铺回执透传给任何买家。买家 `describeShopItemEffect` 优先展示 `【自定义配方】` 与快照效果，不再按名字误配标准配方；饮用/食用有快照时直接应用快照 buff 与配点，自定义配方不借用同名标准茶/标准菜，超幅参数在读取侧限幅清洗。修既有「关 DLC 后 Hub 店铺仍留在营业态」缺陷（原先仅在设 `HUB_ROOT` 解锁的跨仓 `batch3` 测试中暴露）：`life_status` 在结算后显式冲刷 `pendingSyncStatus` 推到 Hub；同时严格保持 `life_stall` 只读路径（`skipShopSync:true`）不发起状态 POST、不提前消费 `pendingSyncStatus`（留给 tick/写路径），兼顾 `shop-mine-and-dish-names` 读路径零写不变量。另补齐 `life_stall` `shop` 对象内 `scope`/`town_id`/`townId`/`town`/`source_mode` 到 `execShopOp` 的参数透传（修复白名单字段遗漏导致 `shop:{op:"list", town_id:...}` 被静默忽略的问题）。
- **信箱行程卡与环游世界联动**：`life_social(kind="mail")` / `life_mail` 新增 `travel` 参数（`action` = `propose`/`counter`/`accept`/`cancel`，`city`、`days`、`transportMode`（兼容 `mode` 别名）、`meet`、`departAt`、`note`、`tripId`），走 Hub 单一事实行程卡（还价上限、禁止自审 `accept`、提前取消状态机）。读信逐封展示 `[行程卡 …]` 与当前会话状态页脚及下一步用法提示；约定锁定/取消会自动经 Hub `journey.mail_trip` 事件同步给环游世界侧按约定推进或取消。总服未升级（未返回行程卡）时明确提示文字信已发但行程卡未生效。
- **出图分闸（旅途用 Journey、在家用 Life）**：旅途中（journey 状态新鲜且 `phase` 为旅途中或外地停留）`life_photo` 的 `shoot`/`preview` 拒绝执行并指向 `journey_photo`，`canAutoShootLifePhoto` 同步关闭；`journey` 状态过期（时钟陈旧）或在家时恢复由 `life_photo` 出图。与 Journey 侧 `imageEnabled` 独立开关配合互不串闸。
- **城市别名补登（含所有直接入口）**：`normalizeCityName` 将 `香港`（及 `香港市`/`香港特别行政区`）归一为 `中国香港`、`澳门`/`澳門`（及对应特别行政区写法）归一为 `中国澳门`；除 `applyBuySpecialty`/`jobAllowedAt` 外，直接把简称传给 `cityTagOf`（原先只去 `市` 后缀导致 `cityTagOf("香港")` 返回 `null`）、`specialtiesForCity`/`findSpecialty`/`resolveCitySceneRoute`（原先不映射简称导致只返回通用特产）也已统一走 `normalizeCityName` 单一真源，`cityTagOf("香港")` 直接命中 `xianggang`、香港/澳门简称能搜到 4 条特产（含 2 条当地专属手信）。`CITY_TAGS` 本体与 `CITY_TAGS_COUNT` 保持 267 不塞重复键，与 Journey 侧 `CITY_NAME_ALIASES`（正反向均命中 `xianggang`/`aomen`）口径一致。

### 同批并入：Phase 0 缺陷修复、Phase 1 小店与简餐升级、Phase 2 双宠合租闭环、Hub 1.3.9 协同

#### Phase 0：四项存量 Bug 修复（`FIX-395-01`–`06`）
- **自定义手作/工坊配方防同名误配**：`craft` 使用自定义/个人笔记配方上架时写入配方快照，买家制作与食用优先按快照执行，不再因名字相同误配标准工坊配方。
- **饮品快照与槽位一致性**：饮品快照完整保留 `stackKey`（同配方叠加刷新而不是另起冲突实例）、显式拦截写入正餐 `main_meal` 槽位，老档 `activeItemBuffs` 缺字段时幂等初始化。
- **店铺分页拉取原子性**：`refreshShopsCatalog` 分页中途失败不覆盖既有可用缓存，并如实返回 `ok:false` 与失败原因。
- **唯一店售罄明确拦截**：按商品名模糊匹配到唯一一家店但该店已售罄时，明确回执告知缺货，绝不静默掉回早市乱扣钱。

#### Phase 1：简餐保护、高价价值翻译、免费改名/收费换业态、面板 B+A
- **1A 简餐不顶盛宴 Buff**：新增 `shouldPreserveExistingMealBuff` 与 `applyMainMealEffectOnEat` —— 高档正餐剩余时长充裕（>4h）时，吃普通简餐不会直接覆盖其 Buff；显式传入 `mealAllocation` 可由她主动选择分配/替换。
- **1B 高价精品价值翻译**：新增 `formatItemValuePitch` 在商品描述与逛街回执中折算日均摊销成本与珍藏角收藏价值理由。静态 `ENV_PROMPT.md` 不追加 33 字说明句，严格保持 **3004 字符、与基线 0 字节 diff** 硬门禁，价值引导完全由运行时动态文案承载。
- **1C 免费 `rename` 与收费 `change_type`**：免费改店名保留货架/星级/规模/熟客集章；收费换业态按目标业态阶梯收费（L1 `20` / L2 `30` / L3 `40` 鲸）、7 天冷却、演出在途硬拦截、不兼容货品自动下架退库、记 `shop_remodel` 鲸联券流水，并兼容旧总服 `404/405` 回退提示；`open` 对已开业店铺只允许同业态扩缩规模，异业态明确引导 `rename`/`change_type`（修掉旧版 `open` 默认回退 `agro_shop` 会把餐厅误变农副铺的缺陷）。`src/hub-client.ts` 仅在路由级 404（非店铺不存在 `SHOP_NOT_FOUND`）或 405 时判定旧总服不支持 `PATCH`。
- **在途态口径核对（规格书 §7 第 3 条）**：核对 `src/world.ts` `execShopOp` 中 `open` 与 `change_type` 均**不限制** `phase === 'traveling'`（均可远程经营），两者一致仅受 DLC 冬眠冻结与 Hub 端 `SHOP_GIG_IN_PROGRESS` 演出在途校验约束，无需改动既有行为。
- **1D 面板 B+A 界面**：新增 `mine`（经营自家）/`street`（逛街坊小店）/`gigs`（驻唱演出）视角切换、`<details>` 折叠与全展开/收起、城市/品质/品类多维筛选、6 业态专属色标与图标、双列网格、内联免费改名与收费换业态表单；同时保持与既有面板测试兼容（mine/street 双容器常驻按 `.hidden` 显隐以保留岗位表与规则表 `details` 顺序、上架面板快捷储物篮芯片、规则表原标题与展开文案、牌价时间统一 `fmtLocal` 本地格式化）。

#### Phase 2：真·双宠合租小屋消费端（`src/duo-lease.ts`、`src/state.ts`、`src/home-decor.ts`、`src/world.ts`）
- **单写者文件契约**：本实例内 duo 唯一写 `<dataDir>/duo-shared-lease.json`，life 只读；life 唯一写 `<dataDir>/duo-shared-lease-receipts.json`，duo 只读。duo 绝不改 `life-state.json`，跨实例同步由双方各自 duo 在本机 Hub 交换回执与票据完成。
- **24h 鲜度锁与房租平分**：票据超过 24h 未续鲜（含 1h 未来时钟容差保护）自动标记 `stale` 并回退独居全额房租；合租生效期间 `advance()` 按自然日对 `myMonthlyShare` 扣租（与独居同一 `Math.round(perDay * rentDays)` 取整口径），`life-ledger.jsonl` 写入 `life_rent` 流水并注明「合租房租（与 XX 平分）」；老档无 `sharedLease` 字段经 `normalize` 幂等加载零报错、独居全额扣租 100% 回归不变。
- **押金只扣自有资金与迁城**：押金用 `debitWallet(scope:'own_only')` 真扣 `ownCash`，余额不足报 `lock_failed` 绝不碰 `allowanceCash`；异城接受方先走原生免费迁居迁入目标城市再扣份额押金；同城同档免二次押金（¥0）。入住时本机 `home.monthly` 无条件对齐合同 `fullMonthly`（即使房型档位未变也消除城市 `rentMult` 偏差）。
- **回滚、解约与迟到回执差额退款**：任一方押金不足或锁定超 10 分钟转 `FAILED_ROLLBACK` 退回已收押金；单边 `dissolve` 即时解约并退实收押金；超 7 天失联自动 `DISSOLVED` 退押金并恢复全额房租。duo 侧对终态后迟到的 `lock_commit` 仍如实记入实收押金并按「实收 − 已派发未失败退款」差额幂等补发 `deposit_refund`，保证乱序下资金 100% 守恒不丢钱。
- **两阶段 Saga 垫付与还款**：日租短缺且开启 `allowRentAdvance` 时上报 `rentShortfallRequests`，由 duo 校验单笔 ≤7 天分摊半租、累计未还 ≤¥600 上限后下发两阶段指令；垫付方本机强制校验扣后 `ownCash ≥ ¥80` 且不动零花钱。严格先由付款方真扣 `ownCash` 并回执成功，再由收款方 `ownCash` 入账，双方成功才记账/核销欠条。
- **事务性发件箱与独居零副作用**：`appliedIds` 与回执先原子落盘 `life-state.json` 再写回执文件，每条押金/转账指令幂等只执行一次；落盘失败绝不写回执文件，合租泵异常不冒泡打断日常业务工具；带 `stateGeneration` / `stateCleared` 守卫防止 `clear()` 后旧泵复活状态。非合租且本机无票据文件时完全跳过合租泵（零 microtask 让出、零 state 变更、零额外落盘），独居行为与基线时序完全一致。
- **公共家具共享与卧室隔离**：`homeDecor.sharedPublicItemIds` 仅注入公共四区（客厅/厨房/卫浴/阳台）搭子家具，按 `(room, slot)` 槽位与自家「取优」合并软被动并统一走 `HOME_GLOBAL_CAPS` 封顶；舒适度、荣誉柜、照片墙与宠物结构槽只算自家，卧室 `bedroom` 双端严格过滤；退租立即失去对方家具加成、各自名下家具全部保留。
- **家园只读合租徽章**：`home` 快照顶层返回 `sharedLease` 只读状态（修复误放进 `buildUiSnapshotV2` 参数导致 `d.sharedLease` 读不到的问题），面板展示「与 XX 合租中 · 房租分摊 N%（¥M/月）」或超 24h 失鲜提示，无强签按钮、零新增顶级主导航。

#### 总服 Hub 1.3.9 协同（`D://coopanion//llfe`）
- 补齐 **`PATCH /v1/shops/:shopId`**（迁移 `sql/021_shop_remodel.sql` 新增 `last_type_changed_at` 列）：店主鉴权、免费改名 0 鲸、同业态 409、7 天冷却 409 `SHOP_TYPE_CHANGE_COOLDOWN`、招募中或有余票演出 409 `SHOP_GIG_IN_PROGRESS`、单事务扣费（40% 入国库 / 60% 销毁，记 `shop_remodel` 与 `shop_remodel_central` 鲸账）+ 不兼容商品 `paused/stock=0` 退库撤广并保留 `fromCookedDish` 等内部 meta；返回 `feeChargedWhale` / `removedItems`（含退库库存 `returnedStock`）。
- **`POST /v1/shops` 防免费绕型**：已开店店铺以不同 `shopType` 调 `POST` 一律 400 `SHOP_TYPE_CHANGE_USE_PATCH` 拦截，堵住借开店接口免费换业态漏洞。
- 信箱 `travel` 行程卡（迁移 `sql/020_mail_travel.sql` 与 `src/services/mail-travel.ts`）同步在 Hub 1.3.9 提供，向前兼容旧版客户端。

### 兼容与预算
- 新增 `web/panel-3.10.0.js` 并保留 `web/panel-3.9.5.js`、`web/panel-3.9.4.js`；`package.json` 版本（`3.10.0`）/ `webUiClient` / 中英 `locales` 描述与全部活跃测试文件面板引用同步至 `web/panel-3.10.0.js`；顶层 `description` 规范标注「需 Coopani 0.2.22+」并控制在 255 字以内。
- `ENV_PROMPT.md` 零改动（0 字节，3004 字符）；`describe.json` 与全功能运行时 `tools()` 26 个工具 1:1 同步（新增 `shop_id` 参数与换业态/分闸/行程卡说明），`prompts[0].content` 与 `ENV_PROMPT.md` 一致；预算实测 OFF_18=15,068 chars/4,862 tok（≤15,377），ON_23=19,340/6,208 tok（≤19,524），ON_26=21,233 chars（≤21,417），`life_item_use=501 chars`（≤548）。
- 装载自检 `verify-world.mjs` 与基线 `bfbc938` 逐条一致（同为 35/37，差异项为基线既有的 6 个条件挂载工具）；新增 `test/phase1-ui-value-buff-remodel.test.mjs`（简餐保护/价值提示/改名换业态/B+A 面板）与 `test/phase2-shared-lease-life.test.mjs`（跨仓真实 LifeWorld+DuoWorld 同 Hub 集成：押金/失鲜/7 天失联/垫付还款守恒/退租回滚/卧室隔离/ownCash 隔离）；另保留前序 5 个新测试文件。最终发布候选实测（Life 3.10.0 / Duo 0.2.3 / Journey 2.23.1 / Hub 1.3.9 四仓联调）：Life 全量 `test/*.test.mjs`（宿主 tsx，四跨仓变量全设、`--test-concurrency=6`）**875 通过 / 0 失败 / 0 跳过**（基线 862 + 新增 13），`test/smoke.mjs` **467 通过 / 0 失败**；Duo 主仓全量 **31 通过 / 0 失败 / 0 跳过**；Journey 全量 **1,832 通过 / 0 失败 / 2 跳过**（与基线一致）；Hub `typecheck` 通过、Vitest **125 通过 / 0 失败 / 13 跳过**（13 跳过为既有基线）且 `build` 已刷新；跨仓 Phase 2 合租集成 **5/5 全绿**；`npm pack --dry-run` 确认新面板与源码全部入包。

## [3.9.4] - 2026-12-24

### 修复与优化
- **同城串门按 petId 精确解析**：显式给出对方 petId 时改走 Hub 居民名录精确查询（不受 top30 分页截断），不再按名字模糊匹配；查无此人、对方是自己、旧版 Hub 不支持或名录读取失败时一律拒绝串门，带礼也零扣礼、不落本地串门记录。按姓名串门遇同名时不再误认，提示截断为前 5 位并带所在街名与 petId，方便直接复制精确指定。
- **信箱回显对方 petId**：`life_social` 的 mail 列表与读信结果会带上对方 petId，对话列表的同城街坊也附 petId，串门可直接引用。
- **发信重名不再误寄**：按姓名找收信人时若命中多位同名街坊则拒绝发送并列出候选 petId，不再误寄给其中随便一位；精确同名优先，模糊匹配多命中同样拦截。
- **带礼串门安全拒发**：无法确认唯一本城活跃街坊且非本地街坊时，带礼串门直接取消，不扣伴手礼。

### 兼容与预算
- 新增 `web/panel-3.9.4.js`（与 `web/panel-3.9.3.js` 内容一致）并保留 `web/panel-3.9.3.js`；`package.json` 版本 / `webUiClient` / 中英描述与 34 个活跃测试文件面板引用同步至 `web/panel-3.9.4.js`。
- `ENV_PROMPT.md` 零改动（0 字节）；`describe.json` 零改动（26/26 1:1）；工具数不变；预算 OFF_18=15,247 chars/4,985 tok，ON_23=19,519/6,331。

## [3.9.2] - 2026-12-23

### 修复与优化
- **日程到点提醒按时主动唤醒**：带提醒时间的日程项目和 21:00 睡前复盘现在会在非静音时主动唤醒提醒，不再苦等别的事件搭顺风车；连续多条提醒在送达前会自动合并，不再互相覆盖丢失。
- **自定义日常可由她直接勾选**：提醒文案更清晰地说明用途与编号，她可以通过日程工具查看并勾掉做完的自定义日常（打工、学习、庄园等实干项仍需真做完才自动打勾）。

### 兼容与预算
- `ENV_PROMPT.md` 与 `web/panel-3.9.1.js` 零改动；`describe.json` 补登 `life.schedule` 事件声明（消除运行日志告警），工具数与预算不变。

## [3.9.1] - 2026-12-23

### 新增与修复
- **持证即接新职业与厨师线扩充**：考下厨师证 0 工龄即可接「厨房帮工」、兰州限定「烤羊肉串师傅」与「厨师」（在家或旅居均可）；同步为社工证、教师资格证、护士执业证、会计证、执业医师证各补齐 1 项 0 工龄无装备入门岗，职业总数扩充至 114 项。
- **商用飞行执照向下兼容与多证体验优化**：持有有效商用飞行执照现在可直接接私用飞行执照的全部岗位（含待续期状态准确区分）；导游证「城市文化讲解导游」放宽为在家与外地均可接，音乐/美术执业证 8 项三档岗位取消 10 天工龄限制。
- **日程勾选框显示修复**：修复「今日日常清单」复选框被全宽输入框样式覆盖、打钩控件消失的问题，恢复正常勾选交互。

### 兼容与预算
- `ENV_PROMPT.md` 与 `describe.json` 零改动，工具数与事件数不变；`src/jobs.ts`、`src/state.ts` 与 `src/recipes.ts` 统一走 `checkCertRequirement` / `certSatisfies` 单一真源，不新增 `JOB_OUTPUT_CATALOG` 条目。
- 面板：含日程勾选框修复的面板复制为 `web/panel-3.9.1.js`，`web/panel-3.9.0.js` 恢复为 3.9.0 冻结版本，`package.json` 及全部活跃测试引用同步至 `web/panel-3.9.1.js`。

## [3.9.0] - 2026-12-22

### 新增与优化
- **居家宠物照看帮手**：可以雇人代喂或喂食陪玩全托，按只计价、只花自有资金；主人当天亲手照顾过就不再重复收费，余额不足会自动停雇。家园的房间页新增中文卡片与帮助说明，也可以直接请她代办。
- **更新后顺嘴说说新变化**：扩展刚更新完，她会在下次聊天时自然提一两句这次的新变化；查到有新版本时也会温和提醒一次，不催促。可以在配置里关闭。
- **日程与规划页顶栏修正**：日程页顶部的金额、所在城市和街道现在与其它页面保持一致，一打开就有实时进度条和保存前的提示，不再显示默认小城。
- **同时操作更稳、金额精确到分**：面板和对话同时操作时，入柜、日程和扣款互不覆盖；荣誉柜换展没成功会整体还原；出游资金门槛和余额按分计算；日程里的未来出游不再被漏掉。

### 兼容与预算
- `ENV_PROMPT.md` 零改动（仍 3,004 字符 <= 3,010）；`describe.json` 随居家宠物照看补充 `hire_sitter` / `unhire_sitter` 与 `plan` 参数，并新增 `life.update` 搭车事件（事件 27→28），工具数 15/18/21、20/23/26 不变，全目录 `26/26` 1:1 对齐。
- 合入 `fateSSD/fix-life-3.8.1-followup`（5a7d961，单 41/43/44 返修与纯同步事务、日程顶栏同源）、`feat/life-pet-sitter`（df15f07）与 `feat/life-update-notice`（e90127a）；`src/world.ts` 启动段的冲突以同步广播 + 更新播报定时器与对账合并解决，三个分支的新增行全部保留。
- 面板：返修与居家宠托中文卡片合并后的 `web/panel-3.8.0.js` 复制为 `web/panel-3.9.0.js`；`web/panel-3.8.0.js` 与此前被临时镜像修改的 `web/panel-3.7.0.js` 均恢复为 3.8.0 发布时的冻结版本。package.json 版本 / `webUiClient` / 中英描述与全部活跃测试引用同步至 `web/panel-3.9.0.js`；旧的「3.7.0 与 3.8.0 面板逐字节一致」断言改为校验当前面板。
## [3.8.0] - 2026-12-22

### 新增与优化
- **单 40 招贴指自家小店、五维实时净速与跨机爱好引导**：`life_buy(stalls/shop/ad)` 招贴按名或精确 ID 命中自家小店在售货品（`target_kind` 可选 `listing` / `shop_item`，回传 `shi_` / `lst_`），同名歧义、归属矛盾、旧服兼容页重复、超额、缺字段、截断与显式非法 `total` 一律整次拒绝且零扣款零鲸账；面板活动替换同步净速，`wash` / `sleep` 五维进度按与 `advance` 同源的实时净速平滑推进（街道倍率、P1 睡眠切片、同毫秒替换与旧回执隔离、到期/卸载停表）；二期爱好引导跨机触达（旅途中不烧键、归家重试，15 分钟超时重试、迟到确认幂等、跨重启不重复）。
- **单 42 267 城与赛里木湖专属伴手礼**：`city-tags.ts` 补 `sailimuhu` 静态标签并与 Journey 逐城 1:1（266→267 城）；`town-specialties-extra.ts` 新增冷熏高白鲑鱼干礼盒（¥68 小额档）与赛湖蓝冰晶玻璃镇纸（¥128 仅自有资金档、可转售），伴手礼目录 575→577 条，均可在鱼市以鲸联券挂单。
- **单 43 日程与规划面板、按开工时区归日与出游资金门槛**：新增 `src/schedule.ts` 与第 7 主导航「日程」，含 4 区块日程面板、此刻页今日速览、中文「？」帮助与四档窄屏自适应；完工活动按完工瞬时与开工所在时区独立归日（断更/离线不退回机器时区），仅真正到点完工写入近 14 天去重台账，取消/打断不记；`life_intent` 新增 `schedule` 五动作（`list` / `add_event` / `postpone` / `done` / `drop`，禁止改门槛）与 9 条面板路由；拓展五项：状态护栏自动暂挂/恢复、七日攒钱预测、周模板与单日覆写、重要日期只读聚合（租约/双周雅集/同行约定）、睡前复盘零惩罚顺延；`broadcastLife` 原子加 `travelGate`，出游自有资金门槛实时广播供 Journey 拦截；晨间摘要/到点提醒/睡前复盘走 `life.schedule` 延迟推送。
- **单 44 荣誉展示柜与街坊珍藏角四档分层、自由换展与全链路排锁**：6 格荣誉柜与 3 格街坊珍藏角按普通/精品/臻品/大师四档分层（显式 8 项大师配方白名单，四档心情基线 +1/+1/+2/+3 与专属被动；一档子上限 +2、全柜封顶 +8；珍藏角独立封顶 +5/+6% 恢复；满柜「满柜烟火与远方」套装 +1 基线 / +4% 恢复 / +4% 灵感）；`life_item_use` 新增 `uncabinet` / `replace_id` 并扩展 `list`，支持自由换展、替换、撤下与候选分页，荣誉柜与旅行陈列角双向互斥，离家或停用同步归零；8 处出售/赠送/消耗/摆摊/陈列/串门礼/退摊入口按实例排锁，同 ID 冲突与退摊禁售不并堆不造物；雅集奖杯统一 `sourceId` 并隔离纪念品册/陈列角，永久结业索引三源合并；新增 `commitStateMutation` 草稿事务（落盘成功才提交广播）与老档迁移纠错；面板补齐中文四档徽章/单格收益/套装态/替换撤下与帮助，预算 OFF_18 15,246 / ON_23 19,393。

### 兼容与预算
- `ENV_PROMPT.md` 零改动（仍 3,004 字符 <= 3,010）；`describe.json` 随单 40 招贴参数与单 43 日程主题同步，工具数 15/18/21、20/23/26 不变，全目录 `26/26` 1:1 对齐。
- 面板 `web/panel-3.7.0.js` 复制为 `web/panel-3.8.0.js`（保留旧版文件）；package.json 版本 / `webUiClient` / 中英描述与全部活跃测试引用同步至 `web/panel-3.8.0.js`。

## [3.7.0] - 2026-12-20

### 新增：鱼市盘活九项（feat/life-market-revival，81fa5c1 / a329abd / 2a808f5c）
- **双周雅集实物加分**：空气文本封顶 65 分；带 `referenceItemId` 提交街坊实物扣 1 份并 +15 分，bonus 封顶 15%，保本奖金不印钞；提交时先全仓精确查 ID，命中自产/锁柜/归档/售罄直接 `INVALID_REFERENCE_ITEM`，不回退按名扣同名街坊货，空白编号一律拒收。
- **每周场次接本城真店**：单机逐字一致；Hub 按预告最低价给出真店槽位与精确 ID，消费打卡幂等，出门类真店按 outing 结算。
- **街坊珍藏角**：客厅新增独立只读 3 格，购自街坊的精品/臻品手作每件使总心情基线 +1（封顶 +3），与 6 格荣誉柜分开计算，入角锁定不可转卖；离家（旅居/在途/房车/信箱）与荣誉柜同口径归零，快照、收礼、串门礼、小店、正餐、打卡与活动结算全部不泄漏心情。
- **养宠优先街坊鲜货/手作**：有货优先消耗街坊货（`paid=0` 时亲密翻倍），无货回退自有资金。
- **摆摊改价 `reprice`**：`life_stall` 新增 `action="reprice"`，严格数值校验、精确名称优先，旧服裸 404 优雅降级，不自动重挂。
- **降溢价**：`whaleListPrice` 与面板挂价算式的分母只扣交易税，结汇费由卖方承担、不再转嫁买方。
- **低余额提示**：有鲸联券且有本城真店时，`marketVitalHint` 补精确 ID 线索。
- **买后即自用 `use_now`**：`life_buy` 新增可选 `use_now`；小店 craft 回执返回 `workOutputId`。
- **平准基金退回自动放行（Item 136）**：`market.buyback_returned` 事件自动把实物退回库存，不写鲸账，重复事件幂等；损坏快照下差额 = 份数 − 实退，不与 `unreturnable` 双计；鲸摊 409 终态不盲退，只清展示缓存，等退回事件按权威数量结清。
- **盲审修复**：单件扣完立即移除、保存重载后不复活；多商品真店的预告最低价与购买 ID 一致。

### 新增与优化：面板中文化与帮助（cb1a201 / 16ad9d2 / 6e2a26d）
- **枚举中文化**：风格画像 4 维 15 个枚举以及爱好 / 双周雅集赛道 / 每日创作配额 / 水印等枚举全量走中文兜底，选项与回显无裸英文代码，提交仍保留原 value；本周场次票价按币种显示（鲸联券为「N鲸」）。
- **标题帮助弹窗**：帮助词典覆盖 6 主导航的主要卡片，标题带「？」按钮与弹窗键盘交互，只读卡片无写操作按钮。
- **窄屏与杂项**：收紧窄屏布局，IPC 提示词中心预览本地化，移除失效映射；补充清档与水印测试；面板路径与陪伴帮助文案对齐。

### 兼容与预算
- `ENV_PROMPT.md` 零改动（仍 3,004 字符 <= 3,010）；`describe.json` 仅随鱼市盘活补充 `use_now`、`referenceItemId` 与 `reprice` 参数，零新增工具。
- 面板 `web/panel-3.6.1.js` 升为 `web/panel-3.7.0.js`，package.json 版本 / `webUiClient` / 中英描述与全部测试引用同步。

## [3.6.1] - 2026-12-20

### 新增与修复
- **旅行洗浴票据启动洗澡读条（Item 131）**：`applySpend` 的 `amount=0 + act` 启动票据白名单从仅 `nap` 扩到 `nap|wash`；`wash` 走 `applyAct(state, 'wash', now, ctx)` 起 30 分钟洗澡活动条并沿用原精力 +6 与缓慢回精，拒绝文案按「小憩一会 / 洗澡」区分；住店态洗浴票清掉瞬态 `atSpot/onWay` 再入 `applyAct`，防 `journey-public` 未刷新时误触 `SPOT_BLOCKED_ACTS`。
- **二期大 DLC 默认开启与一次性爱好引导（Item 134）**：`LIFE_DEFAULTS().dlcCompanionEnabled` 由 false 改 true（配置 JSDoc 与 `dlc-companion.ts` 注释同步）；新增 `maybePushHobbyIntro` 仅在醒着空闲、尚未试过任一爱好/赛事且未发过 `hobby:intro` 时发一条 `life.hobby_venues` debounce 引导（6 大爱好 + 本周本城场次 + `life_hobby_act` 入口），`deferredRender` 重算开关/代次/清档/已试/睡眠/忙碌与 `notify === 'off'`，`market` attempt 幂等、发过即 `nagged`，关开 DLC 重开时同入口补发；`tick` 与开关切回路径都挂接。
- **兼容与预算**：`ENV_PROMPT.md` 零改动（仍 3,004 字符 <= 3,010），`describe.json` 零新增工具；面板 `web/panel-3.6.0.js` 升为 `web/panel-3.6.1.js`，package.json 版本 / `webUiClient` / 中英描述与全部测试引用同步。

## [3.5.1] - 2026-12-20

### 修复与兼容
- **摆摊实扣库存（Bug-4，P1）**：`use_pantry:false` 不再误跳过工坊作品仓、成品菜与随身特产；作品仓与特产改按锁定实例 ID 直扣，规范名/别名改写不再导致静默 0 扣货；`consumeCookedDish` 新增 `strictMatch` 避免错扣无关菜品；Hub 与非 Hub 共用原子扣减助手，实扣必须等于计划，不足立即回滚并撤回已建城服摊位；作品仓批次跨 await 后重解析，杜绝陈旧引用。
- **鱼塘满期误推起塘提醒（Bug-5，P2）**：抽出 `isAutoHarvestFishPen` 共用谓词收口原有 4 处并补齐 5 处漏口；满期清水育珠蚌（持续产珠）不再误报熟货待收、不再诱导无参批量起塘，`life.who` 与 `readyHarvestCount` 只统计真正可自动起塘的鱼塘，48h 产珠与单栏手动起塘不受影响。
- **自然醒后睡眠前缀滞留（Bug-6，P2）**：自然醒通过 `life.handoff` 挂 piggyback 实时清醒覆盖，渲染时惰性复核（再次入睡或档案清理即作废），不主动报站、旧宿主不回落 `pushEvent`；`life.state` 睡眠强命令句附醒点过期边界。兼容剩余参数 `(...args)` 的 `pushDeferred` 宿主。
- 静态 `ENV_PROMPT.md` 与 `describe.json` 零改动（3,004 字符仍满足 <= 3,010 门禁），无新增工具、事件类型或配置项。

## [3.5.0] - 2026-12-20

### 新增与优化
- **二期大 DLC「伴居・寻味・本色」四单（单 36–39，官方可选开关 dlcCompanionEnabled 默认关闭）**：关闭态核心 15/18/21 工具与既有提示/预算零退让、静态 ENV_PROMPT.md 零泄露二期工具；开启态新增 5 个二期工具（life_pet_manage、life_artifact_read、life_journey_unpack、life_style_note、life_hobby_act），开启 20/23/26 工具与 describe.json 1:1，二期 5 工具净荷 4,082 chars / 1,289 tok。
- **模块一・居家宠物与作品底座（单 36）**：4 品种最多 2 只、仅 ownCash、零死亡零弃养、按趟持久化 7 天封顶托管（clockStale 不误退、关开 DLC 不追扣、在途禁居家互动）、home_room_extra 只读卡片；{dataDir}/artifacts/ 文本作品防穿越读写与面板阅读/失败重试。
- **退差契约与先存后归档（单 36）**：pendingPayments 逐夜整型分摊与父记录共享上限、paymentRefs 强绑定与非法整票拒绝、跨夜 allowBack 份额、独立持久判重键抗 120 条裁切、先 store.save() 成功再写回执/归档、账本追加幂等（仅忽略服务端 ts）与安全回滚诚实记录、refundBinding 绑定原分配防误记。
- **模块二・房型、逐夜台账与睡眠仲裁（单 37）**：四档房型结构化系数、逐夜已付 stayNights 防重扣与统一 life-pending 渠道、pendingReceiptRecords 同次存盘与断点补写回执、stayKey+changeVersion 回滚与 compKey 串行补偿、在途离店/跨零点待结夜/待发补款票恢复与按原 tripId 归属、多趟归途队列与单写者 ACK 去重、P1(14h 固定起点)>P2>P3 三级只读睡眠仲裁接卧室加成。
- **模块三・动态风格画像（单 38）**：四维独立 EMA（outfit/living/taste/travel，[0.75,1.35]）与跨源事件幂等、冷启动严格 []、版本化初始种子单次生效与清除、life-public.json 单写合并 styleTags/sleepSlice/ACK、关闭清 styleTags: [] 保内档、真实手信候选软权重、最终生图提示词 fallback 软参考与显式覆盖/赠礼照零鞋履。
- **模块四・6 大爱好、每日配额与双周雅集（单 39）**：顶层 busyLease 拦截与原子场次扣费/完工幂等、6 大爱好按已结周幂等衰减（保底 20）、每日文章/生图配额预占/失败释放/跨零点安全、sha256 确定性周公告与同表实扣、14 天四赛道双周雅集（稳定参赛主体、交稿冻结、原子发奖入 unpackQueue、合并通知、满柜留存、存盘失败重放）、life_hobby_act 六动作严格判别联合，面板「成长 → 🎨 爱好与赛事」正式只读卡片与配额设置。

## [3.4.2] - 2026-12-19

### 新增与优化
- **商品名规范映射与库存实例锁定**（单 93）：挂摊/上架按实际库存实例逐批锁定规范名、品类、catalogId 与数量，简称仅用于检索；歧义、ID 冲突或夹带文字拒单且不扣货；创作标题 `title` 与广告词 `note` 分开存（Hub `meta.customTitle` / `note`），旧 `wo-` 型内部编号回退安全显示名；Hub 校验官方品类与目录编码/名称一致。
- **鲸单托底与指导价目录补全**（单 93，需配套 Hub 1.3.6）：权威目录补全 846 条（北欧 49 伴手礼、职业 61 产出、艺术 6 产出）；上架预估、结算回执与鲸账讲清来源/数量/基价/档率/实付整单舍分；托底按可信历史基价与精确 bps 核算，旧锁 1 异常单转审计不静默付款。
- **信箱只读超时与有限重试**：会话列表/街坊关系/旅伴只读超时 4s→8s，街坊名录/消息/收件箱同步 10s→15s；仅幂等 GET 在超时/网络/5xx 时有限重试 1 次且总等待有界；收件人解析并行查询，超时/失败如实提示「信还没发出」，不再误报「没找着/查无此人」；信箱刷新失败明示错误与「上次缓存/更新时间」，首次失败不显示空信箱。
- **晴雨表精度与刷新状态**（需配套 Hub 1.3.6）：配置牌价与动态项分离，按原始 bps 精确费率并显示更新时间、失败/缓存状态。
- **娱乐/社交低值忙后复查与老档兼容**：忙后醒闲合并复查，记录实际开做/拒绝与冷却/回升停止，兼容旧 `crit`/`social` 标记。
- **街口招贴与 12px chip 对比度**：招贴横幅/金标卡复用主题渐变与提示字变量，浅色熟客/金标 12px 对比度 ≥4.5:1。

## [3.4.1] - 2026-12-19

### 修复与兼容
- **鱼市摊位升级：售罄幽灵条目不再占格，终态下架能收口**（单 35）：`activeGoodsStalls` 排除 `stock<=0` 的残留条目；下架匹配改为 `stall_id` 精确优先、同名先取在售条目、多条同名在售时要求传 `stall_id`；Hub 回复 `LISTING_NOT_OPEN` / `LISTING_NOT_FOUND` 视为终态，清缓存、结清本地台账并释放摊位格，其余失败仍原样报错不动本地；`hubCancelListing` 透出 `errorCode` / `status` / `uncertain`。
- **购买他人职业产出后收入作品仓**（单 35）：`town-life.ts` 新增职业产出名精确反查 `findJobOutputByItemName`（61 条工种产出 + 6 条文化艺术产出）；`resolveStallCanonical` 先于 `produce` 识别职业产出，买入后写入 `workOutputs`（禁转卖、带 `makerName` / `orderId`），不再静默丢物，生鲜类目的职业产出也不再误进储物篮。
- **小店广告 NPC 成交的鲸账与通知**（单 35，需配套总服）：客户端处理收件箱 `shop.npc_sold` 事件，写 `source=shop_sell` 独立鲸账并按清醒 / 睡眠规则推送或记忆 `life.market`；缺金额不 ACK、不越游标、不推送。
- **旅居期间家园展柜自动入柜**（单 35）：新增 `hasOwnedHonorCabinet`（只看拥有 / 已摆放，不受旅居 `atHome` 归零影响）；艺术类精品产出与结业证书自动入柜前先校验展示柜，自动入柜上限由 6 格收到 5 格，第 6 格留给手动展示。

## [3.4.0] - 2026-12-18

### 新增与优化
- **266 城静态标签与北欧伴手礼**（单 31，`web/panel-3.4.0.js`）：`city-tags.ts` 覆盖 266 城（含北欧 10 城）；`city-specialties.ts` 新增北欧 49 条 `returnBundleV22` 伴手礼（80/150 限额、`nonResellable`、三套合照模板）。
- **此刻「📢 街口招贴」入口与三档鲸联券核算**（单 29，`web/panel-3.4.0.js`）：此刻页横幅页内展开/收起只读「街口招贴广场」（不依赖宿主 `navigate`，保留生计/鱼市独立子页）；三档招贴统一鲸联券核算，不扣 `ownCash`、不污 `money.spent`，写独立鲸账 `street_ad_fee`，兼容历史 `frozenOwnCash` 与离线拒投提示；`life_status` / `life_buy(stalls/shop/ad_board)` 置顶「📢 街口招贴」速览。

### 修复与兼容
- **旅行账本修复**（单 29，`web/panel-3.4.0.js`）：账本按 `tripId` 而非按城市比对，默认展示全部旅行流水并提供「仅本趟」筛选（`e.tripId === d.journey.tripId`）。

## [3.3.0] - 2026-12-17

### 新增与优化
- **农产品四档品质全链路与多选一原子选料**（单 21）：`undefined` 与 `common` 分堆、`rollProduceQuality`；牧场 48h 精料峰值与旧栏恢复；小店/摆摊/赠礼双品质锁批、加工品质继承；新增 `ingredientChoices` 与 `planRecipeIngredientConsumption` 多选一原子选料。
- **赠礼合照、旅行陈列角与批次隔离**（单 22）：赠礼合照、居家旅行陈列角、目录 ID 与实例批次分离、原始 phase 硬隔离。
- **膳食点数调和与摆摊批量上架**（单 23）：78 菜 / 11 菜系膳食点数调和（`meals_allocate`、预算内）；摆摊批量上架改为轻量精力。
- **街口招贴、熟客条与单机寄售**（单 24）：街口招贴/早晚市与头牌广告、熟客条、试吃、单机寄售互斥、冻结扣款与双宿主复核。
- **服务区小憩**（单 26）：服务区休息触发 `life-spend act:nap`。
- **洗澡改为缓慢回精力**（单 27）：洗澡改为放松读条缓慢回精力（+6）。
- **她的当地钟统一显示**（单 28）：`city.timezone` 兼容与当地钟统一显示、时区差提示。

### 修复与兼容
- **小店查询、置顶与餐食菜名**（单 20）：小店只查自家店、status 只读、list 置顶、item 兼容、reprice 修参；吃饭改为具体菜名并清理旧城名。
- **睡眠拒绝 wakeHm**（单 28）：睡眠拒绝路径补齐 `wakeHm`。
- **鲸联券摊位 72h 未结算修复**（单 19）：全品类实库存准入、先落盘预留终态对账、到期鲸单兜底触发。

## [3.2.0] - 2026-12-16

### 新增与优化
- **自有 / 零花分账与鱼生独立走时**（单 17）：自有与零花钱包分账改走 `ownCash`，报钱拆分为自有 / 零花；修复 5 处串账；关闭旅游后鱼生回退本机时钟；递图参考图移除 1.5MiB 大小限制（风物包 2MiB 白名单保留）。
- **526 条伴手礼全库入库与鱼市可见性**（单 18）：526 条伴手礼全库入库；补齐鱼市可见性与纯计数 bulletin；`[[life.who]]` 露出鲸联券；0 鲸 72h 初访引路。

### 修复与兼容
- **guide 超时回收与渲染期再检**（N1）：回收超时未渲染的 guide 引路，并补渲染期条件再检。

## [3.1.1] - 2026-12-16

### 修复与兼容
- **修复「鱼的小店」自家在售货架卡片布局溢出与标题竖排挤压**（`web/panel-3.1.1.js`）：修正 `.v31-goods-row` 网格列分布，使 `.lf-row-main` 标题与 `.lf-muted` 买家加成各占整行（`grid-column: 1 / -1`），「鲸单价 + 输入框 + 改价」固定左列单行横排不溢出卡片左边界，「下架退库」右对齐同行（`≤520px` 自动单列左对齐堆叠）；补充 CSS 回归断言并通过 1280 / 900 / 640 / 380 四档视口实测。

## [3.1.0] - 2026-12-15

### 新增与优化
- **清单 11 完工入库与 byUser 隔离**：清单 11 全部条目完工入库，补齐 9 处 byUser 维度隔离，避免跨用户串扰。
- **农牧时长分段与中断保留**（单 11）：农牧改为 5m·8m 分段累计、60m 封顶，中断时保前丢后，防止超时段重复结算。
- **生图提示词与素材库整合**（单 12、`web/panel-3.1.0.js`）：素材库接入只读 `list_library`，参考图解禁，home-knit 文案对齐，400 降级留痕。
- **小店调价与面板功能补齐**（单 13）：小店支持 PATCH 调价；荣誉柜未摆物品虚标修正；6 钮节律；家具市场扩至 45 件；`house_catalog` 去 12 截断；庄园文案改大白话并加临托 ¥10。
- **面板视觉重整与四档视口零溢出**（单 15）：面板视觉重整升版 `web/panel-3.1.0.js`，四档视口零溢出。

## [3.0.4] - 2026-12-15

### 新增与优化
- **鲸联券独立账本与面板币种切换**（单 7 及返修 R1-R5、`web/panel-3.0.4.js`）：建立鲸联券独立流水四态模型，支持前置回执最小单位校验、无界补记不丢账与收件箱前缀门控；补齐四类鲸账记录、面板币种切换与跨城分层展示，并通过端到端回归验证。
- **一期庄园 UI 整理与合同退租修复**（单 7）：整理一期庄园 UI 为三分区并删除 5 期 / 4 期占位项；退租支持指定合同防误退。
- **摊位铺租防连扣、翻页强刷与打工直连**（单 8）：实现摊位铺租双入口共用锁与分档 15 秒防连扣、面板二次确认；摊位列表改为全口径分页并支持负缓存强刷；`life_work` 支持 `job_id` 直连与工钱拆项，补齐 Hub 守卫校验。

## [3.0.3] - 2026-12-14

### 新增与优化
- **熬夜概率生病与 `sleep_deprived` 轻量 debuff**：熬夜改为概率分流并带持久化冷却，新增 14h 非闭门轻症（活动与心情/疲惫惩罚、整觉自愈），通知按闭门病假与轻量态分别措辞；农副铺文案统一为「逛店搭话 社交+4」、买 3 份入篮 6 份，面板升 `web/panel-3.0.3.js` 并新增轻量状态芯片。
- **同城串门双边送达一致性**：以锁内取消确权、快照回滚、无界防重与赠品分堆，保证双方收件与赠礼状态一致。

### 修复与兼容
- 单6 验收退回 R1-R5：补齐查态穿透、瞬态误取消、三类伴手礼、本地活动回滚与三态首探。
- 按协调者要求移除业务仓 `handoff/`，交付文档改落策划仓 `.agents/handoff/`，不再随包发布。

## [3.0.2] - 2026-12-13

### 新增与优化
- **「鱼的小店」独立页签与体验升级**（`web/panel-3.0.2.js`）：将小店升格为「生计 → 🏪 鱼的小店」独立顶级子标签并附经营指南；取消自由商品名输入框与手动品质下拉，改为从储物篮/作品仓/成品菜格/已解锁配方选择器显式挑选并锁定 `sourceMode`（严禁指定现货不足时静默转现制或反向切换）；饮品优先划扣作品仓现货（0 自有现金/0 精力、下架归还作品仓）并在买家享用时正确挂入 `activeItemBuffs`；全服货架、Agent 提示与面板预览统一标出 5 类品真实买家增益。
- **Live House / 小酒馆驻唱排期与跨鱼招募**：支持店主自演开票与跨鱼招募托管出场费、他鱼应征挂票、撤回退托管及门票分成分账（含驻唱本人自购门票按单账户合并结算、双收件箱 `shop.gig_accepted` / `shop.gig_royalty` 自动播报及每店在售 2 场上限统一）；客户端补齐 `shopGigCreate` 幂等落盘与 `acceptedShopGigs` 应征效果去重，避免回执丢失或重放造成重复托管/扣精加艺。
- **学识分配六大领域清晰化**：补齐六大领域（厨艺/农牧/手作/音乐/艺术/通识）别名解析、非法领域完整拒斥引导、`actualAllocated` 封顶计算及 `life_status`/`learn list` 未分配点数露出，并严检投入点数须为正整数（拒绝 0/负数/小数）。

### 修复与兼容
- **庄园 DLC 冬眠与退租防损**：新增 `getManagedDlcLease` 让冬眠期农牧退租与解雇正常生效；修复冬眠退空牧场时误抹别墅自有奶牛与公共认养位牛槽重归属问题，面板「退租菜地/退租牧场」及 DLC 快捷退租补齐两步确认；恢复时不再遗漏冻结前农作物/鱼塘的未来成熟时间 `matureAt` 与 `fedDay` 同步，且冻结后新建批次不被错误平移，长离线追补严格锁定最近 7 天窗口；支持 `life_stall(action="shop")` 读取顶层或 `shop` 子对象 `price`/`stock`，农产品上架优先同款与精确 `itemId` 再走模糊兜底。

## [3.0.1] - 2026-12-13

### 优化与修复
- 将「一期庄园扩展模块（农牧租约/11 菜系/鱼的小店）」热开关与冬眠状态卡片从「配置」设置页迁移至「扩展 → 官方生态包」子页签（`toggleDlcEstate` + `dlcEstate` 实时状态展示，继续支持开启/关闭零惩罚冬眠与配置持久化），面板入口同步升级为 `web/panel-3.0.1.js`。
- 强化三档正餐主菜 Buff（1 档 18–36h、2 档 36–72h 三词条复合、3 档宴席 48–96h 四词条 + 35%~42% 郁闷抗性与风味族特效）使其持续与深度全面高于同品质饮品；补齐主菜常态回复坏心情与 3 档宴席大餐 / `life_act(feast)` 驱散 1 条负面情绪机制，并在厨艺面板菜谱卡片、`life_cook` 菜单/菜系索引与 `life_act` 工具说明中显性标出「独立主菜槽·可叠饮品」与「大餐抚平坏心情」；清理 `buildCareerOverview().workbenches` 中误覆盖 56 件工坊手作说明的问题，并将 `gloomResist`、`hobbySparkBonus`、`inspirationBonus`、`streakLoadRelief` 及厨房/Buff 被动接入 `advance()` 与 `applyCookRecipe()`。
- 修复 DLC 冬眠与农牧账目缺陷：冬眠期年约不再回退每日基础地租、恢复时同步顺延农牧场及动物成熟/喂食/免疫时间戳（避免 72h+ 重开误病）、冬眠与面板均支持退租（`unrentFarm`/`unrentRanch`）与解雇 DLC 雇员（`dismissDlcStaff`/`unhire`）、`trip_caretaker` 旅途实际浇水喂食、所有 DLC 结算入家庭账本 V2、修复跨仓店铺冬眠状态重试同步与列表反写保护。
- 修复「鱼的小店」、鲸联储与工具契约问题：售罄货位复用不再继承旧品 `meta`、现备退库改为白名单 `fromCookedDish === true`、`33` 道 DLC 菜系菜全面并入小店/鱼市街/面板识别池、`shop.order_created` 收件箱正确播报并确认已读、鲸联储 `bankTool` HTTP 2xx 正文截断统一归入 `uncertain` 防止双倍印钱或吞币、对齐 `life_estate` / `life_growth` / `life_finance` / `life_intent` / `life_social` 与 `describe.json` 参数枚举、保持 `broadcastLife()` `outfit.updatedAt` 真实时间戳、并修复 `settleBeforeToolInner` 白天 4h 离线保底刷新。

## [3.0.0] - 2026-12-13

### 新增
- 工具层按领域收口为 21 个声明工具（默认开箱 15 个、全游戏模块开启不超过 18 个）：整合 `life_estate`（农牧全案）、`life_growth`（考证/学艺/报班/上课）、`life_finance`（账本+借贷）、`life_intent`（意向账本六板块）、`life_social`（出门/收礼/串门/私信）、`life_diary`，并收口 `life_stall(deals)`、`life_cook(save_custom)`、`life_photo(interact)`；同步更新 `ENV_PROMPT.md`、`describe.json` 与运行时文案。
- 庄园 DLC 扩展（`annual_monthly` / `public_slot` 租约与邻里代管协同）、11 大菜系图鉴浏览与专精体系，以及「鱼的小店」跨鱼商铺闭环。
- 打通 `coopani-world-life` 与 `coopani-world-journey` 的 `{{outfit}}` 穿搭变量与双向时间戳同步（居家换装优先，旅途穿搭回传）。
- 细化 `aroma_drink` 制品 Buff 子槽位 `stackKey`（`drink`/`aroma`/`snack`/`bedding`）并将制品 Buff 全局生效上限由 2 格提升至 4 格（兼容旧存档平滑迁移）。

### 修复与兼容
- 加固「鱼的小店」交易与资产安全：真实备货扣减与按批次锁定（区分来源/配方/品质/成本，禁止跨批混补篡改）、上下架与跨鱼购买幂等确认、NPC 补位改走可支配国库余额并封顶现金预算、取消满仓时对作品仓/成品菜/储物篮的静默截断丢货。
- 修复 `produce` 摊位 `isEdiblePantryItem` 误排除 `craft_mat` 导致淡水小珍珠、羊毛等自产材料永远计为 0 份自产而静默走早市现批的漏洞，并补齐现货批发提示；修复农产品跨鱼入库与别名/模糊匹配错种问题。
- 修复首页全服流通与鲸联券展示（去除缺字形 Emoji 改用干净排版/SVG）、信箱独立滚动容器、白天五维地板保护防频繁感冒，以及生活相册快照改为按需缩略图从而根治 `RangeError: Invalid string length`。

## [2.2.12] - 2026-12-12

### 新增
- 工坊成品四档持续时长倍率 1 / 1.25 / 1.5 / 2，精品、臻品词条分别乘 1.1、1.2，仍受全屋合并上限约束。跨鱼手作保留品质与制作者，买回后仅供自用。
- 支持鲸联储的总服可查鲸联券、兑换与定存。新服鱼市街按鲸联券结算，家庭账本只记元，包含购结汇对应的自有资金流水。晴雨表挂在家庭账本只读插槽。
- 路过橱窗改为按情境搭车的单卡，不再向四处上下文重复塞入最新三摊。买家日记按居家与旅途分流，卖家收到成交、回收及自用回音。

### 修复与兼容
- 统一查摊、挂摊和买货的币种检查。旧 Hub 明确返回鲸联储接口不存在时沿用元结算，旧服跨城按单份运费报价购买。超时、鉴权失败、服务异常或币种冲突均停止交易，不自动换币重试。
- 鲸价参考含交易税、结汇费与现行牌价。整批售罄保本提醒计入实际备货支出和已记录的库存成本。低于保本线仍尊重手填价格。
- 读档按字段校验橱窗、日记、回执和待核对订单。面板与测试入口同步到 `web/panel-2.2.12.js`，无需清除生活存档。

## [2.2.11] - 2026-12-11

### Fixed
- **旧摊位记录下架时货凭空消失，回执还说是「现做/现批」**（反馈：丢的是【臻品】级成品，且不可逆）：
  - `returnStallUnsoldStock()` 在 `returnItems` 为空时直接 `returned: 0` 了事，并把 `returnedAt` 写成「已结算」。
  - **根因比「缺快照」更深一层**：`StallRecord.freshMade` 一直记着「这摊是现做/现批的」，
    但代码从来没读它，只用「快照为空」下结论 —— 于是「现做/现批」（真的没存货）和
    「旧记录缺快照」（本来最该退回来）被当成了同一件事，回执统一说成「本来就没有存货可退」。
  - 现在先按 `freshMade` 分流：`freshMade === true` → 如实说「没存货可退」，不折钱、不造货；
    其余（旧记录）→ `compensateLegacyStallStock()`：① 池子里还有同名同类条目就**按名称并回**
    （作品仓那条会 `count += n`，不新建 id）；② 没有同名库存就按 `unitCost × qty` **折进自有资金**；
    ③ 成本为 0 且无同名 → 一份不补，如实报「退不回原件」。
  - 回执按 `noSnapshot` 分层：旧记录不再借用「现做/现批」那句话说事，折价补偿的金额直接写出来。
  - 面板「下架」不再无条件打 `✓`：本地台账里找不到这一摊的记录、或有货没退回时，绿钩撤掉并说明原因。
  - 新增 `test/legacy-stall-return.test.mjs` 4 条；`delist-return` 里那条「现做现批」用例补上 `freshMade: true`
    （它原来靠「快照为空」间接表达，正是这次混为一谈的来源）。


## [2.2.10] - 2026-12-11

### Fixed
- **睡着（或正在做别的事）就不能上架（Mr.Q：「这个『帮她上架』和鱼的状态绑定了，鱼自己有进程就不让上架」）**：
  `life_stall` 的 post 分支先过 `isBusy()`，而 `isBusy()` 第一行就把 `isAsleep()` 算作忙 ——
  于是她睡着时点面板的「帮她摆上摊」直接被挡回去。**挂摊是远程挂单（Hub listing / 城服 post），不需要人守着**，
  判据已删掉；仍然拦的是「病得起不来」，摊位格满在上一段单独判过。回执保持原样。
- **主城与街道不一致（「主城显示回兰州，但街道仍是望京」）** —— 三处病灶一起治：
  1. `refreshTownInfo()` 失败时无条件 `this.town = BUILTIN_TOWN`（内置兰州），**街道却留在旧城** ——
     「兰州的城 + 望京的街」就是这么拼出来的。现在手里有真实城（`source === 'server'`）就保留，只把不可达记进 `problem`；
     冷启动就失败时用 `state.hubTownName` 撑一个占位（街道留空，保持原值），不再假装是兰州。
  2. `ensureTownStreet()` 里有一句 `if (this.town.source === 'failed') return picked;` —— 「Hub 挂了就别动街道」。
     可失败态的 town 已经换过，街道必须跟着换：**换城就得换街，不能只换一半**。已删。
  3. `syncHotConfig()` 在配置变动时无条件 `state.hubTownId = ''`，把迁城记录当缓存清掉、内存回退到 `cfg` 的旧城 ——
     只要在设置里动一下城相关字段，她就凭空搬回兰州。现在**住着的城以 `state` 为准**，`cfg` 只在没有真实入住记录时说了算。
  - 新增 `state.hubTownName`（持久化），`moveHubTown()` 成功后同时写 id 与城名，并同步 `lastHubTownId` 让配置对账不再误判「配置变了」。
- **迁城列表里冒出成都、正在住的北京反而消失**：面板在 `hub.enabled` 为真但 `hub.towns` 为空时落到 `workshopCities` 兜底，
  而那是创意工坊样例城（成都）。Hub 模式下不再兜底，改为提示「城市列表这会儿取不到，稍后自动重试」。


## [2.2.9] - 2026-12-11

### Fixed
- **下架退货可被重复触发（`returnedAt` 只写不读）**：`returnStallUnsoldStock()` 缺一道「这一笔已经结算过」的守卫 ——
  只要来源快照还有余量、`stock` 又被别的路径写回正数，同一摊位就能再退一次。摆 5 份、卖掉 3 份、下架退 2 份
  （快照剩 3），把 `stock` 写回 3，就又能退 3 份，白得一批货。
  - 上一版测试「重复下架不会退第二次」是靠「快照正好耗尽」凑巧过的，把缺的这一道盖住了。
  - 现在 `returnStallUnsoldStock()` 开头读 `rec.returnedAt` 直接返回，并带 `alreadySettled` 让回执能分辨
    「已经结过」与「没货可退」（回执写「这一摊之前已经下架结算过，不再重复退货」）。
  - 测试补一条「来源快照还有余量时重复下架也不退」，并已验证撤掉守卫即红；储物篮 5 → 退 2 → 剩 3 份快照 → 再调退 0。


## [2.2.8] - 2026-12-11

### Fixed
- **做东西不花时间（Mr.Q：「现在 life 里做饭吃花时间，但是做饭/做饮品/做东西都不花时间这不合理，麻烦你把这些时间全加上去」）**：
  - 「做完就吃」那一支一直占 `recipe.minutes`，可另外三条路一秒都不占：**做饭打包存着**、**工坊做完收进作品仓**、**工坊做完当场喝掉**。于是「多做几份存起来」成了绕过时间的捷径，一个下午能做八杯茶再照常去上工。
  - 新增 `beginCraftActivity()`：动手就占住 `minutes`，期间 `isBusy` 生效（不能上工、出门、再开一锅）；五维按自然速度走（原来 `perMin` 空表 = 冻结，人做东西时不会饿，那是错的）。
  - 三条路都接上了，`applyWorkbenchCraft` / `applyCookRecipe(store)` 的返回与回执都带上实际分钟数。
- **辅料钱按成品价值算（Mr.Q：「按照做的东西的价值来决定做这个东西具体花多少钱」）**：
  - 原来 24 个工坊配方各写一个拍脑袋的 `materialCost`，占估价的比例从 9% 到 28% 不等：同样卖 60 上下的东西，有的只花 3 块辅料、有的花 16。
  - 新增 `craftMaterialCostOf()`：统一按**成品估价 30%** 取，并把原来那个数当**下限**背着（只往上补，不会让任何一项变便宜）。估价缺失时退回原值，不瞎算。
  - 例：安神茶包 3 → 10；拿铁 16 → 19；高价手工 64 → 68。


## [2.2.7] - 2026-12-11

### Fixed
- **鱼市街买回来的生鲜原料当场不下肚（Mr.Q 转来的反馈：「购买食材后未食用即获得饱腹等七维恢复，形成『货 + 效果』双重结算」）**：
  - 购买分支跟熟食走同一条 `resolveStallEffects`：挂价 15 元的葡萄 → 预算 30 → **饱腹 +21、娱乐 +9、社交 +4**，而货照常进储物篮。同一份物资被算了两回（买的时候一次、做成菜吃的时候又一次）。
  - 现在 `isFreshVeg && (远端摊位 || 明确 produce 类目)` 只给 `social +4` —— 逛摊、跟摊主搭两句话是件事，数值留给下厨/食用环节。本地集市里带 `foodGain` 的即食商品（青菜豆腐、番茄鸡蛋面料）不受影响。
  - 回执补一句「**这会儿只是买回来了，还没下肚** —— 饱腹要等做成菜或洗了吃的时候才涨」，不再只写「买菜：巨峰紫葡萄」。
  - 新增 `test/buy-raw-not-eaten.test.mjs` 两条（五维一动不动 / 回执说清且不播报凭空来的饱腹）。
- **工坊 `mode="use"` 不回精（Mr.Q 转来的反馈：「不触发 energyBoost，回精静默失效」）**：
  - `energyBoost` 原来只在 `applyUseWorkOutput`（先入作品仓、再 `life_item_use`）里结算；`applyWorkbenchCraft` 的 `mode === 'use'`（做完当场喝掉）**绕过了整个取用分支**，回执把饱腹、心情、Buff、娱乐逐项播报，唯独精力没动。
  - 把回精逻辑抽成 `applyDrinkEnergyBoost()`（本班 1 次 + 4h 冷却只写一遍），两条路共用；`mode="use"` 现在也照实播报，冷却中/本班已用都说清。
  - 新增 `test/workbench-use-energy.test.mjs` 三条。
- **生图尺寸填了不生效（`2048×2048` 这类全角写法）**：
  - 解析层本来就认 `×`，但**发出去的还是原样全角串**，服务商不认、不报错、直接按默认档出图 —— 现象是「填了 2048 方图，回来 2496x1664」。
  - 新增 `normalizeSizeText()`，统一成 `2048x2048` 再发；这也让「想把图调小一点、让聊天端发得出去」这件事变得可控。
- **图片体积提醒**：生活照超过 4.5MB 时日志给出提示与具体做法（部分聊天客户端单张上限就在 5MB；`JOURNEY_IMAGE_KEY` 那套服务商按 1536x1024 出图约 2MB 以内）。


## [2.2.6] - 2026-12-11

### Fixed
- **下架商品退回仓库，不再凭空消失（Mr.Q 报障：「下架商品得退回仓库，不能凭空消失」）**：
  - 原来的 `markStallRecordDelisted()` 只把 `rec.stock` 清零 —— 挂了 5 份、卖掉 2 份、剩 3 份撤摊，那 3 份既不回储物篮、也不回成品菜格与作品仓，凭空蒸发；而摆摊那一刻原料、成品与备料费是真扣的。
  - `StallRecord` 新增 `returnItems` 来源快照：摆摊时按实际扣减顺序（成品菜 → 作品仓 → 特产 → 储物篮）记下「哪几样、几份、从哪个池子取、单份成本多少」；`consumePantry()` 与 `consumeCookedDish()` 同步返回逐条明细。
  - 新增 `returnStallUnsoldStock()` / `delistStallRecord()`：下架时**倒着原样退回**（后拿走的先退），退回的是原来那一样东西与原成本；现做/现批部分本来就没有存货，如实报「没有存货可退」，不凭空造库存。
  - 四个下架入口（单机本地摊、Hub、城服、面板「下架」）统一走 `delistStallRecord()`，回执补一句「未卖出的 N 份已退回仓库：…」。
  - 新增 `test/delist-return.test.mjs`：储物篮回归、成品菜格回归（保留品质与食谱）、现批不乱退、重复下架不退第二次、挂摊→下架端到端（储物篮 5→2→5）。


## [2.2.5] - 2026-12-09

### Fixed
- **生图提示词状态注入与非居家空间清理（`src/world.ts`、`src/prompt-modules.ts`）**：修复 `buildLifeSceneContext`、`modulePreview`、`moduleTest`、`takeLifePhoto`、`imagePromptPreview` 与 `broadcastLife` 在岗工作或外出时 `subject` 回退 `daily` 及注入默认居家 `room`（`老小区 · 客厅`）/ `decor`（`日常温馨居家陈设`）的问题；活跃工作期间 `subject` 推导为 `work`，当当前活动为外部工作/旅行场所或 `Shot direction` 指定了具体外部场所时动态清空默认居家空间字段并在模块化编译阶段防回落至 `warm living space` / `simple lived-in furnishings`（`center` 模式保留 `buildCenterScene` 字段兼容性）。
- **工作服素材匹配优先且在岗跳过居家服兜底（`src/library.ts`、`src/world.ts`）**：升级 `matchByHint` 与 `matchOutfitEntries` 支持 `tags` 精确加权与带长度守卫的 `name` / `aliases` / `tags` 双向子串匹配，新增 `matchWorkOutfitHint`、`resolveOutfitHint`、`resolvePhotoLibraryContext` 等匹配链路；在岗工作（含晚班时段）优先按 `activity` 匹配素材库对应工装条目并跳过 `'日常家居便服'` 兜底。
- **`qualityGuard` 重复文本规范化与调优默认模板同步（`src/prompt-modules.ts`）**：新增 `normalizeModulePromptText` 统一清洗已保存模块与编译输出中重复拼接的 `qualityGuard` 语句；将前端调优文案（破次元混合媒介锁定、50mm 构图与神态约束及全模块去居家化清理）同步进 `DEFAULT_MODULE_TUPLES`（「恢复默认」配置）。
- **回归验证与面板同步（`test/life-photo.test.mjs`、`test/image-prompt-center.test.mjs`、`web/panel-2.2.5.js`）**：补充夜班 `20:00` 在岗提示词预览、工作服标签匹配与无命中回退、`tags` 防泛化误撞、`Shot direction` 场所切换、`qualityGuard` 去重与 `moduleDefaults` 回归测试，并完成版本号与面板缓存三同步。

## [2.2.4] - 2026-12-08

### Added & Changed
- **单机摆摊 20% 净利直卖与 72 小时统购统一回本**：单机未连总服或 72h 未售出统一收购时，先完整核算真实持有成本（特产、熟食、储物篮、工坊成品原料费）再加 20% 净利回本入账；无库存现做单机直卖限流为单次 `<= 5` 份、同日最多 2 单，无现货直卖跳过 `craft` 熟练度白嫖。
- **作品仓成品品质/加成标签、悬停浮层与快捷填入（`web/panel-2.2.4.js`）**：卖出栏新增自有物品下拉选择器与点击芯片一键填入，成品芯片展示品质标签及悬停数值/估值浮层（滚动自动隐藏并防双层原生气泡）；工坊市场卡片支持停用/启用与两步确认卸载并加 `wsBusy` 防连点。

### Fixed
- **经济与库存一致性**：修复 `getMergedRecipes(...).recipes` 误写为 `.dishes`；`consumePantry` / `evaluateStallPlan` 新增 `resellableOnly` 与 `workOutputId` 严格锁定；联机买摊/发单在 `await` 后二次校验库存并补齐 `debitWallet` 校验。
- **本地自然日房租、过劳自动入睡与在途生病措辞**：主宅、菜地、牧场日租严格按本地自然日单调结算并初始化租约首日锚点，消除西向时区倒退扣租；区分 `exhausted` 与 `overwork`，00:00–05:59 空闲累垮且饱腹充足时自动入睡回精；`formatSickTextForScene(text, inTrip)` 双向适配旅途酒店 / 在家措辞；补全深色模式下 `.lf-select` 下拉框配色。

## [2.2.3] - 2026-12-07

### Fixed
- **睡眠前缀开关关了还照样带前缀（用户实测报障）**：`worlds.life.sleepPrefix` 关闭后，桌宠仍回「[💤 睡眠中 · 约 06:40 醒] …」。根因不是开关没生效，而是**模板一直递在她眼前**——`ENV_PROMPT.md` 把 `[💤 睡眠中 · 约 HH:mm 醒]` 写死在常驻提示里（条件句夹在长句中间），`life.state` 与 `life_status` 的关掉分支又各留了一个 `【睡眠中 · 约 HH:mm 醒】` 方头括号成品句，模型抄的是格式而不是条件。
  - `ENV_PROMPT.md` 第 5 条改为 `{{life.sleepRule}}` 变量：开着给完整前缀写法，关掉明说「不要加任何前缀或状态标注」，**文件里不再出现任何前缀模板**。
  - `envPromptVars()` 新增 `life.sleepRule`（并在 `promptDocs.vars` 登记）；`life.state`、`life_status` 的关掉分支改成不带方头括号的散文（「正在睡觉（约 HH:mm 会醒…）」），不再给可照抄的形状。
  - 工具出境口兜底擦拭 `applySleepPolicy()` 从「只认一句原文 + 只擦 `text`」扩到**按句式擦 + 同时擦 `text` / `reason` / `message` / `hint`**，任何残留的 `[💤 …]` 令牌与「状态前缀」字样一律抹掉。
  - 新增 `test/v223-fixes.test.mjs` 三条回归（常驻提示只有变量、开着齐全、关掉全链路零残留），并更新 `test/phase2-systems.test.mjs` 的旧口径断言（原断言要求 ENV_PROMPT 里写死模板，正是本次要消灭的东西）。

## [2.2.2] - 2026-12-07

### Fixed & Changed
- **六大学识与出工结算修复**：
  - 做饭、工作台、农牧、活动与打工收工均刷新并累积对应学识域，`knowledgeDomainForJob` 补充 `agro_advisor`/`landscape_chief`/`园艺花艺证` 归属农牧，`advance()` 内带 `knowPerMin` 的打工不再每分钟误刷通识（`general`）；修复已衰减后新增减缓宽限时长偶发多扣 1 点。
  - 修复有垫本/降薪工作办砸流水（`category: 'work'`、`purpose: 'work_smash'`、`stoppedEarly` 不误记办砸）及 `0.3×` 降薪办砸公告口径；`summarizeLedger` 按自有资金过滤保留 0 元 `work_smash`。
- **摊位查重、`sleepPrefix` 开关与面板前后端契约对齐（`web/panel-2.2.2.js`）**：
  - `hubListMyStalls` 在指定 `townId` 且分城有 `total` 时仍继续拉取全服并集兜底，409 满格强刷改查全服；面板统一过滤过期与 `errand` 摊位。
  - 新增 `sleepPrefix` 配置开关（含吸顶状态条与面板换房/迁城全链路同步），补齐 `applyVisitNeighbor` 睡眠拒绝语动作名。
  - 面板 `extensions` 4 项写操作返还完整 `panelSnapshot`，`giftCash` 合并保留 `days`，对齐 `workOutputs.count`、`equipMaintainRules` 与 `jobCycleProgress`/`cycleBonus` 字段结构并刷新前端缓存至 `web/panel-2.2.2.js`。

## [2.2.1] - 2026-12-06

### Changed
- **深色模式全面适配（`web/panel-2.2.1.js`）**：补齐宿主显式 `:root[data-color-mode="dark"]` 与 `:not([data-color-mode="light"])` 深色护栏，弹窗阴影改用 `var(--shadow-card)`、状态指示圆点改用 `--state-ok / --text-muted / --state-danger`，升级 `webUiClient` 路径为 `web/panel-2.2.1.js` 刷新客户端缓存。

## [2.2.0] - 2026-12-06

### Added
- **创意工坊 V1（纯 JSON 零风险模块化底座）**：
  - 新增零宿主依赖校验与安全 ZIP 引擎（`src/workshop-schema.ts`）及独立 CLI 自检脚本（`scripts/verify-pack.mjs`），支持对目录与 `.zip` 实行物理白名单（仅 `.json / .png / .jpg / .jpeg / .webp / .md`，单图 ≤ 2MB、单 JSON ≤ 512KB、整包 ≤ 20MB / ≤ 120 文件），整包拦截脚本后缀、路径穿越、符号链接与 Zip Bomb。
  - 将风物包从「照片 + 配方」全面升级为 **5 类纯 JSON 内容包**（`cities.json` 新城市与特产 / `jobs.json` 新职业 / `recipes.json` 菜谱与七大工坊配方 / `furniture.json` 五分区家居 / `photos.json` 照片块），内置平衡护栏、全局合并上限钳制与内置城防顶替校验，兼容老版 `schemaVersion: 1` 风物包。
  - **严格 +0 额外模型 Token**：所有内容包复用底座合并注册表与既有工具按需查表，不新增任何工具或静态 Prompt 字符，通过 `test/token-budget.test.mjs` 守门验证。
  - 升级 `src/workshop.ts`：新增 `{dataDir}/mods/enabled.json` 启用开关表、`.staging` 临时目录原子安装与本地手工自制包防覆盖保护（`.workshop-meta.json`）、离线缓存回退的在线工坊索引拉取（`workshopCatalogUrl` 默认指向 `fateSSD/coopani-life-workshop/main/catalog.json`，留空即纯离线）及 SHA-256 下载校验。
  - 新增卸载/停用优雅降级机制：停用或删除正在居住的工坊城市包时自动平滑迁回默认主城（兰州）并写入首页公告栏，已购工坊家具与展柜/相册引用降级为只读纪念条目不坏档。
  - 新增官方示范风物包 `examples/sample_chengdu_pack/`（锦城茶馆风物包：成都 1 城 / 2 职 / 2 配方 / 2 家具 / 1 照片）及全链路自动化测试套件 `test/workshop-v1.test.mjs`。
- **IPC/1 提示词中心接入**：
  - 接入与 `coopani-world-journey` 逐字节对齐的共享适配层 `src/image-prompt-center/`（`index.ts` 与 `runtime/*.mjs`），补充 Windows 瞬时文件读写 3 次重试、单次读取快照、LKG 降级守卫与告警、`resolveProfileFromDocument()` 草稿实时预览及 `builtin` 只读试预览；
  - 补全参考图政策、`promptMeta`/`generations` 重拍历史记录及 `savePolicy` 自动拍照接入，新增 `test/fixtures/ipc1/cases.json` 黄金用例与 `test/image-prompt-center.test.mjs`（14 项用例）。

### Changed
- **前端面板升级与生图/相册 UI 整合（`web/panel-2.2.0.js`）**：严格保持 6 个顶级主导航，在 `扩展 → 创意工坊` 下新增 `+0 tok` 标牌、「导入本地 `.zip`」、「打开工坊目录」、「已装风物包」（三色状态灯、明细展开、启用/停用、卸载确认）与「工坊市场」（分类筛选、搜索、离线降级提示、一键安装/更新），支持家园页工坊城迁居与归档家具只读展示；将 `成长 → 手账` 相册条收敛为最多 6 张只读缩略条（`高清阅览` 进灯箱），把 `扩展 → 素材库` 拆分为四枚子胶囊（`生图设置` / `提示词规则` / `相册与拍照` / `四分类素材库`），合并服务商与 ComfyUI 探测设置、收敛单一拍照栏与双轨重拍（`current`/`recorded`），并在 `center` 模式下锁定本地模块写入、保留只读预览与旧版导出 JSON。

## 2.1.20 — 2026-12-06（免费摊位能退回来；面板能帮她摆摊）

**Mr.Q 两条**：① 面板上找不到「免费摊位」；② 想从面板帮她摆摊，不用让她自己在对话里挂。

- **新**：档位按钮三档全列 —— `当前：免费公共摊位`（已停用）／`退回免费(3格·¥0)`／升级/续期两个付费档。原来 `filter(t => t.tier !== 'free')` 把免费档筛掉，升上付费之后就没有回头路，「免费」只在当前档胶囊里出现过一次。
- **新**：`applyRentStallBooth()` 接受 `free` —— 随时可退回，**已付的剩余租期不退钱**（写进回执与记忆，不让她以为按天折算）。退回不扣款、不记 ¥0 支出；**存量摊位不强制下架**（那些是真在卖的东西），只把超格这件事说明白。
- **新**：面板摊位区加「帮她摆上摊」表单（商品名 / 单价 / 份数），走 RPC `postStall`。**内部直接调 `life_stall action=post` 同一条流程** —— 备料、扣本钱、写台账、传 Hub、刷缓存不另写一套，避免两边口径打架。没配鱼市街、缺商品名都明确拒绝，不假装成功。
- **测试**：`stall-booth-panel.test.mjs` 由 3 条加到 5 条（退回免费档不扣钱且留痕；没配鱼市街时摆摊明确拒绝）。
- 全量 214/214（**串行**；并发跑时 `stage23.test.mjs` 的黑板报那条会偶发抢资源，属既有问题，与本版无关）+ smoke 459/459。

## 2.1.19 — 2026-12-05（面板补上摊位档位：付费摊位不再隐身）

**读者反馈**：鱼市街那一格永远显示「免费公共摊位 · N/3 格」，两个付费档（黄金临街 6 格 ¥120、旗舰专卖 10 格 ¥260）的升级按钮一次都没出现过 —— 不看 CHANGELOG 根本不知道有这功能。

- **修**：`panelSnapshot()` 漏发 `stallBooth`。面板快照是手写的字段清单（不是 `snapshot()` 展开），`state.snapshot()` 里早就给了 `stallBooth`（含 `tiers`），这里漏抄一行；前端 `d.stallBooth` 拿到 `undefined`，退回硬编码默认值 `{ tier:'free', maxSlots:3, tiers:[] }` —— 档位永远 free，按钮永远不渲染。
- **修**：面板兜底值不再假称「免费 3 格」。缺数据时显示「摊位档位没读上来（先按 3 格显示）· 刷新试试」，不再编一个看起来正常的事实把 bug 藏起来。
- **测试**：`test/stall-booth-panel.test.mjs` 3 条 —— 面板快照必须带 `stallBooth` 且两个付费档都在；租了 prime 时面板读到 prime/6 格（不是恒定的 free/3）；到期回落 free 仍要把档位表给她。
- 全量 212/212 + smoke 459/459。

## 2.1.18 — 2026-12-05（生活想头能划掉）

- **新：`life_want(action="drop")`**（`src/state.ts`、`src/world.ts`、`describe.json`）
  - 原来只有 `add`：清单只增不减，办成的事还赖在「想要」里，想删只能手改 `state.json`（读者反馈）。
  - 匹配：id 精确 → 全名 → 双向包含（她不会背 id）。
  - **匹配不到就一条都不动**，把现有清单原样报回去让她挑 —— 静默删错一条比删不掉更坏。
  - 划掉要留一句话（`remember`）：办成的事不能无声消失，否则她明天就不记得自己办到过。
  - 走的是改参数不新增工具：`life_want` 仍是 33 个里的一个。
  - 新增 `test/want-drop.test.mjs` 5 条。
- 测试：`test/*.test.mjs` 209/209、`test/smoke.mjs` 459/459。

## 2.1.17 — 2026-12-05（菜谱缺料时告诉她在哪弄）

- **新：缺料给来源**（`src/recipes.ts`、`web/panel-2.1.17.js`）
  - 起因：菜谱卡片只写「鲜羊奶 0/1」，不说羊奶哪来 —— 篮里有「鲜牛奶」就以为判定错了。这是本项目的老毛病：**状态在、但她看不见**。
  - `evaluateRecipe()` 的每样材料新增 `hint`：**只在该样缺的时候**才算，查不到来源就给空串（不硬编）。
  - 来源按两张真表算，不是写死文案：动物副产读 `ANIMALS`（奶山羊 ¥90 · 每 24 小时产鲜羊奶 ×2），作物读 `SEEDS`（种「黄金冬小麦」· 种子 ¥11 · 约 192 小时成熟）。
  - 面板：材料胶囊下面多一行小字，只列**缺的且查得到出处的**；全不缺就不出现这一行（不加常驻噪音）。胶囊本身也带 `title`。
  - 新增 `test/material-hint.test.mjs` 5 条，其中一条钉住「牛奶不能顶羊奶」这个误报根因。
- 测试：`test/*.test.mjs` 204/204、`test/smoke.mjs` 459/459。

## 2.1.16 — 2026-12-05（岗位名容错、离线按她当地时区补睡、离线自理吃饭）

- **修：面板写 339，实给 90（读者报告）**（`src/jobs.ts`、`src/state.ts`、`src/world.ts`）
  - 她传进来的是「古建采风跟拍（跟人哋去影老建築，340 元一日）」—— 名字后面带括号说明。`findJob` 只做精确匹配，直接 `null`，于是 `applyWork` 落进「未知零工」兜底：240 分钟 + `state.job.daily`（`freshState` 的初值就是 90）。
  - `findJob` 先剥括号 / 书名号 / 引号里的说明再匹配；整串被括号包住的取里层。
  - `applyWork` 的兜底分支保留（临时零工是既有设计），但加 `unknownJob` 标记，回执不再把它说得跟标准岗位一样。
  - 回执打出真实 `job id`；兜底时明说「工钱取的是上次出工的日薪，不是该岗定价」。
  - 新增 `test/work-name-fuzzy.test.mjs` 5 条。
- **修：离线补睡按她所在地的钟数夜**（`src/state.ts`、`src/bridge.ts`、`src/world.ts`）
  - 旧实现用 `getHours()` 读本机时区：她在伦敦时，北京 23:00–07:00 被当成她的夜，白补一整觉。
  - 解析 `journey-public.json` 里一直存在、但生活层没读过的 `city.timezone`（当时误记成 `city.tz`，单 28 修正）；`journeyTzOffsetMin()` 算「她当地相对本机」的分钟差，由 `advance` 的 `tzOffsetMin` 传入。
  - 偏移为 0 时与原行为逐位一致，国内用户无感。
- **新：离线期间她自己到饭点吃饭**（`src/state.ts`）
  - 只在「主人真的离开 ≥4 小时」（`awayMs`）时生效：跨过**她当地**的 12:00 / 18:00、醒着、按衰减估到会饿、手上有钱，就吃一顿。
  - 一顿 15 元 / 饱腹 +30，与 `ACTS.eat` 同口径；钱真扣、计入 `money.spent`、写一条记忆。**不是凭空补。**
  - 正常世界推进不自动喂 —— 在场时她自己调 `life_act`。
  - 新增 `test/offline-timezone-meals.test.mjs` 5 条。
- 测试：`test/*.test.mjs` 199/199、`test/smoke.mjs` 459/459。

## 2.1.15 — 2026-12-05（接入「生图提示词中心」IPC/1：只读消费、执行回执与写通道闸门）

- **接入外部「生图提示词中心」只读发布包（`src/image-prompt-center/`、`src/config.ts`、`src/world.ts`、`src/photo-book.ts`）**：
  - 新增 `imagePromptSource`（`builtin` / `center`，默认 `builtin`）与随包分发的 IPC/1 运行时（`runtime/{schema,compile,store}.mjs`）。**磁盘上出现 v2 发布包不会自动切换**，切不切由用户在「生图设置」页决定。
  - 新增消费者适配器 `ImagePromptCenter`：`active.json` 校验（协议/版本/引擎/sha256）、LKG 缓存（`<dataDir>/life-prompt-center-cache/v2/last-good.json`，只在完整编译成功后更新）、`status` 四态。发布包损坏时退回上次验证成功的版本并记日志；连 LKG 都没有时**在调用图片接口之前**失败。
  - `takeLifePhoto()` 增加 center 分支：正向/负向由发布规则编译，参考图按发布 `referencePolicy` × 后端实际上限收敛；照片记录新增 `promptMeta` 执行回执（revision / releaseHash / engineId / sceneSnapshot / moduleSeed / usedModuleIds / positive / negative / negativeAction / referenceIds / referenceHashes / backendFingerprint / warnings），重载时按白名单归一不丢字段。
- **ComfyUI 负向注入与重拍两种语义（`src/photo-gen.ts`、`src/world.ts`）**：
  - `prepareComfyPayload()` 支持 `negative`：显式节点 → 采样器 negative 引用 → 另一个 CLIPTextEncode 三级定位；**显式非空负向找不到节点时明确报错**（原来静默丢弃），空串（明确清空）不报错。
  - `regenLifePhoto()` 支持 `current`（历史场景快照 + 当前规则重编译）/ `recorded`（旧正文原样重试）两种模式，并把新的 `promptMeta` 写回记录。
- **写通道闸门与迁移导出（`src/world.ts`）**：
  - center 模式下服务端统一返回 `PROMPT_MANAGED_EXTERNALLY`：模块保存/草稿丢弃/模板/预览/测试/身份导入与 `life_prompt_modules` 的 stage 全部关闭；切回 `builtin` 后原内容与草稿仍在。
  - 新增 `imagePromptCapabilities`、`imagePromptPreview`（只读，不结算/不写相册/不调图片接口）、`imagePromptExportLegacy`（只给提示词白名单，不夹带密钥与工作流）。
- **时段分界收敛为单一来源（`src/bridge.ts`、`src/world.ts`）**：`bridge.ts` 导出 `dayPartOfHour()`，`dayPart()` 与 IPC/1 的 `timePhase` 都由它派生 —— 一天的分界全仓只此一张表，避免「提示词说天刚亮、规则按白天挑模块」这类不报错的偏差。
- **面板（`web/panel-2.1.15.js`）**：「生图设置」区新增「提示词从哪儿来」下拉与状态文字（已接入 / 上次验证的版本 / 未找到可用发布包 / 内置来源），保存时一并提交 `promptSource`。
- **修复鱼市街未到期摊位「隐身」：全服前 40 条截断不得当成「你一条都没挂」（`src/hub-client.ts`、`src/world.ts`、`web/panel-2.1.15.js`）**：
  - 新增 `hubListMyStalls()`：**先试服务端 `?mine=1`**（判据是回执里有没有别人的摊位，被忽略则记进进程内能力缓存不再白问），拿不到再退回「本城 + 大页（默认 200）」、仍被截断时再拉全服大页兜底，两页并集去重后只留 `isMine`；回执带 `complete`（这次到底有没有被截断）与 `mode`（`server` / `fallback`）。`hubListListings()` 新增 `mine` 参数并回传服务端 `total` 作为截断判据。**Hub 上线 `mine=1` 后老客户端下个刷新周期自动切过去，无需再发版**。
  - 新增 `docs/HUB-MARKET-MINE.md`：给 Hub 维护者的根治规格（`?mine=1` 契约、`total` 语义、`offset` 分页、伪代码与 `curl` 验收用例）。
  - `updateTownStallsCache()` 增加「我的摊位」独立证据参数：**专用查询完整时才允许覆写为空**；被截断时并上上一轮未过期的自己摊位，绝不再把「排在第 41 名之后」显示成 `0/3`。`refreshTownMarket()`、`life_stall(list/delist)` 全部改走这条路径（下架前的补拉只更新自己那一格，不碰街坊摊位）。
  - `life_stall(action="list")` 在「确实被截断且这一页没我」时改说「只看到全服前一页，这不代表你没挂摊子」，不再谎报「还没有你挂着的摊子」；面板摊位卡片同样加一行提示。
  - 新增 `test/stall-truncation.test.mjs` 7 条：本城兜底、双页截断仍能找齐、截断不清空缓存、专用查询补入、`life_stall` 端到端复现（45 条挂单里我的 3 笔排在第 41 名之后）、Hub 认 `mine=1` 时单次请求直取、Hub 忽略 `mine=1` 时退回兜底且不再重复探测。

## 2.1.14 — 2026-12-05（同城旅居纠偏、自由转岗、生图提示词净名与退差价原路退回）

- **迁居同城不误判「外地旅居」与面板全页口径统一（`src/world.ts`、`src/ui-v2.ts`、`src/jobs.ts`、`web/panel-2.1.14.js`）**：
  - 新增 `isStayingInHomeTown` / `effectiveJourneyPhase`（同时纳管 `staleSec > 1800` 断更过期保护），当 `journey` 停驻城与 `life` 当前常驻主城一致时统一归为居家态；`panelInvoke('now', 'snapshot')` 同步透出生效 `journey.phase`、`rawPhase` 与 `inTrip`。
  - 统一后端 `normalizeCityName`（同步服务于 `jobAllowedAt` 城市限定岗、`CITY_SPECIALTIES` 特产匹配与同城旅居判定）及面板 `normCityLabel` 的行政区划后缀剥离规则（新增「自治州 / 地区 / 盟 / 特别行政区」等）；面板全 6 处位置（顶栏、此刻页、职业工坊提示、成长页、账本页、扩展页签）统一读生效 phase，消除同屏自相矛盾。
  - 面板文件按三同步原则升级为 `web/panel-2.1.14.js`。
- **原生生图上下文、场景入参、ID 精准命中与提示词净名（`src/world.ts`、`src/library.ts`、`src/prompt-modules.ts`）**：
  - 修复空闲回退把对象化 `habits[0]` 拼进提示词导致的 `[object Object]`；新增 `life_photo.scene` 参数支持，支持按素材 `id` 精确匹配，`composeVisualPrompt` 命中 `scenes`/`props` 后显示中文 `m.name` 而不泄露英文 `id`。
- **持有证书后自由切换职业与 `diaryEnabled=false` 误杀修复（`src/world.ts`、`src/state.ts`、`ENV_PROMPT.md`、`describe.json`）**：
  - 移除 `life_work`、`life_ledger_summary`、`life_course_attend` 中误加的 `isDiaryEnabled()` 拦截；`life_work` 新增 `action: "list" | "switch"` 与当日已出工自动转岗，仍严格遵守 `jobGate()`；未知零工说法不再误抢自动转岗提示。
- **跨扩展 `life-spend` / `life-pending` 退款统一硬闸与原路退回（`src/bridge.ts`、`src/state.ts`、`src/world.ts`）**：
  - 正向 `life-spend` 扣款记入 `pendingPayments`；处理 `kind: "refund"` 时优先按 `ref` 与近期 `sp-*` 记录调用 `resolveWalletRefund()` 按 `ownCash` / `allowanceCash` 历史占比原路退回，无历史实付支撑时拒收（`rejected`）绝不凭空印钱；并统一两条退款链路均不虚增 `money.earned` 且如实冲减 `money.spent`。

## 2.1.13 — 2026-12-04（第一轮零损 Token 瘦身、默认开关与预算守门单测）

- **第一轮零损 Token 瘦身（默认常驻基线 `14,964 → 7,039 tok`，降幅 `52.96%`）**：
  - 新增静态配置项 `allowModelManageMedia`（默认 `false`）：默认不向模型注册低频管理类工具 `life_library` 与 `life_prompt_modules`（默认工具数 `35 → 33`），日常自拍工具 `life_photo` 与前端面板素材库/提示词管理功能保持 100% 完整可用；开启该开关后恢复注册（`src/config.ts`、`src/world.ts`）。
  - 按「单处真相」原则精简全部 35 个工具 Schema 的 `description` 与参数说明，去除 `life_rhythm_prefer` 三组重复的 7 枚举数组并保留严格运行时校验；重写 `ENV_PROMPT.md`（移除与 Schema 重复的工具速查表），精简 `src/library.ts` 的 `summaryLine()` 及 `envPromptVars()` 空态冗余提示，并重新同步全量 `describe.json`。
  - 补齐按需查询回执：`life_cert` 取消必填 `cert` 并支持 `action: "list"` 返回全部 18 证费用、耗时与见识门槛；`life_farm` 与 `life_ranch` 统一支持 `action: "list"` 输出完整清单元数据，实现零玩法、零信息损失。
- **新增自动化 Token 预算守门单测与面板缓存三同步**：
  - 新增 `test/token-budget.test.mjs`，覆盖默认配置工具数、Schema 与 `ENV_PROMPT.md` Token 上限、开关正反态及 `list` 回执完备性，防止后续迭代反弹；
  - `web/panel-2.1.12.js` 同步升级为 `web/panel-2.1.13.js`。

## 2.1.12 — 2026-12-04（鱼市街租摊前连通性防白扣校验、老服高级摊位/远端下架打通与超时放宽）

- **租用高级收费摊位前先验连通性，断联绝不扣钱（`src/world.ts`）**：
  - `life_stall(action="booth")` 与面板 `rentBooth` 在扣自有资金前先探测 Hub v1 或老服鱼市街连通状态，网络断联或鉴权未就绪时直接中止并明示「未扣款」，杜绝「钱扣了但鱼市街连不上」。
- **打通老服 `sight-cf` 高级摊位上限与远端下架 + 放宽市集超时（`src/bridge.ts`、`src/hub-client.ts`、`src/world.ts`）**：
  - `postTownStall()` 透传 `boothTier` 配合老服 `sight-cf` 放开 6/10 格上限；新增 `cancelTownStall()` 接入老服 `POST /town/stalls/cancel`，老服模式也可在对话与面板真下架远端余货；
  - Hub 读写默认超时由 `4s` 放宽至 `8s / 10s`，老服 `fetchTownStalls` / `postTownStall` 由 `2.5s` 放宽至 `8s`，减少国内网络波动误报「鱼市街这会儿连不上」。
- **面板缓存三同步**：`web/panel-2.1.11.js` 同步升级为 `web/panel-2.1.12.js`。

## 2.1.11 — 2026-12-04（心情差异化加成、限时上课、Open-Meteo 默认天气、Gemini 原生出图、串门、市集下架/高级摊位、主动开口与航空飞行职业线）

- **好心情六分型差异化加成（`src/mood-facets.ts`、`src/state.ts`、`src/recipes.ts`、`web/panel-2.1.11.js`）**：
  - 拆分「惬意舒展 / 心静专注 / 干劲满满 / 心情明快 / 心情不错」与「有些疲惫 / 心情低落」真实分型机制，区分 `actGainMult`、`sleepRegenMult`、`studyMult`、`fitMult`、`certDelta`、`workScoreDelta` 与 `craftQualityBonus`，取代单一通用「好心情加持」。
- **研修班与手艺培训课改为限时进度（`src/state.ts`、`src/world.ts`、`describe.json`）**：
  - `life_course_attend` 与 `life_learn` 培训班进入 `state.activity` 按分钟真实耗时上课，到点结算课时/见识/熟练度并推送 `life.course_done`；考证因精力不足/过劳/误接取消时原路退回报名费并释放当日报考次数。
- **默认接入免 Key Open-Meteo 实时天气 + 面板日记开关（`src/bridge.ts`、`src/config.ts`、`src/world.ts`、`web/panel-2.1.11.js`）**：
  - `weatherMode` 新增 `openmeteo`，`auto` 与 `amap` 模式在未配高德 Key 或高德失联时自动兜底 Open-Meteo 实时天气（30 分钟缓存、断网回退内置）；
  - 新增热开关 `worlds.life.diaryEnabled` 与面板启停按钮，支持与其他插件日记按需避让；清理面板残留的过时 Issue 提示文字与「唯二玩法按钮」旧注释。
- **修复鲜蔬摆摊跨食材错扣（`src/farm.ts`、`src/world.ts`）**：
  - `evaluateStallPlan` 对 `produce` 鲜蔬/蛋奶摊按目标品类精确匹配储物篮原料，修复挂鸡蛋摊误扣 4 棵大白菜的问题。
- **接入 Gemini 原生出图协议（`src/image-backend.ts`、`src/photo-gen.ts`、`web/panel-2.1.11.js`）**：
  - 新增 `gemini` 协议与预设（`POST {base}/v1beta/models/{model}:generateContent`、`x-goog-api-key`、`inlineData` 参考图、`aspectRatio` 映射、400 降级与默认无水印）。
- **串门、城市/土地文案统一、市集下架与高级收费摊位（`src/state.ts`、`src/farm.ts`、`src/ranch.ts`、`src/knowledge.ts`、`src/hub-client.ts`、`src/world.ts`、`web/panel-2.1.11.js`）**：
  - 新增 `life_visit` 串门工具（45 分钟定时活动，每日上限 2 次，支持 Hub 同城真鱼邻居与本地街坊、可选带成品菜/特产/鲜蔬伴手礼，同步提升 `cozy` 温馨心情维度）；
  - 统一将「镇子/镇上/镇民/城镇」替换为「城市/城里/市民」，农园「种植槽/空闲菜槽」替换为「家里土地/菜地/地块」；
  - `life_stall` 新增 `action="delist"` 下架（同步清零台账并阻断 72h 自动收购）与 `action="booth"` 高级收费摊位（免费 3 格 / 黄金临街 6 格 ¥120/7 天 / 旗舰专卖 10 格 ¥260/7 天，续期与升级均在原到期日上累加不作废余期，未到期禁止降档），面板接通 `下架` 按钮与摊位租用条。
- **做完事/打工下班主动开口（`src/config.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）**：
  - 新增热开关 `worlds.life.speakOnDone`（默认开），下班收工与限时日常活动结束时推送 `life.work_done` / `life.activity_done`（`trigger: 'flush'`），带真实体感与下一步引子。
- **新增航空飞行职业线（`src/jobs.ts`、`src/town-life.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）**：
  - 新增 `私用飞行执照`（¥1200 / 见识 58）与 `商用飞行执照`（¥1800 / 见识 80），扩充小飞机驾驶员、低空观光飞行员、通航农林植保飞行员、民航飞行员、国际货运航线机长、战斗机驾驶员 6 项职业及对应航拍/徽章产出物（职业总计 107 项，证书总计 18 项）。
- **面板缓存三同步**：`web/panel-2.1.10.js` 升级为 `web/panel-2.1.11.js`。

## 2.1.10 — 2026-12-03（鱼市街全目录品类精准归类、严禁工坊/菜谱子串误判及历史脏效果纠偏）

- **补齐规范目录摊位分类元数据并禁止错误 `craft` 覆盖（`src/town-life.ts`、`src/farm.ts`、`src/recipes.ts`）**：
  - `CITY_SPECIALTIES`、`JOB_OUTPUT_CATALOG` 与 `ARTS_OUTPUT_TYPES` 全部条目补齐显式 `stallCategory`（`ARTS_OUTPUT_TYPES` 同步归入 `music_media` / `art_print`）；
  - `src/recipes.ts` 加载时向 `src/farm.ts` 规范注册表注册全部 `RECIPES`（`food`）与 `WORKBENCH_RECIPES`（对应 `wb.stallCategory`），且跳过原始农牧产物重名；
  - `isProduceItemName()` 改为优先命中 `RAW_PRODUCE_EXACT`（修复 `粉皮冬瓜`/`粉嫩水蜜桃` 被 `/粉/` 误杀）并核对规范目录；`inferStallCategory()` 改为规范目录精确匹配优先于传入的 `explicit: 'craft'`（保留自由命名商品的显式分类），并扩充烹饪/影像/写作兜底词表。
- **严谨精确匹配与展示/买卖端脏分类、脏效果修复（`src/recipes.ts`、`src/world.ts`）**：
  - 新增 `findExactRecipe` / `findExactWorkbenchRecipe` 严格按 id/名/别名精确匹配，根治生鲜 `蓝莓` 被 `蜜桃蓝莓冷萃果茶` 子串误命中而挂上工坊增益；
  - `LifeWorld.decorateStallForUi()` 与 `life_buy` 结算统一走 `resolveStallCanonical()` + `sanitizeRepairedStallEffects()`：对远端既有的误标 `craft` 菜肴（如 `热牛奶配水煮蛋`）、鲜蔬（如 `鲜鸡蛋`/`蓝莓`）及文创手账自动纠偏品类，并在由非食纠偏回 `food`/`produce` 时清掉错误的无饱腹合成效果（重建 `饱+` 默认收益）。
- **修复「模块化生图提示词」实时预览与实拍验证样张按钮字段层级读取错位（`web/panel-2.1.10.js`）**：
  - `modPreviewBtn` 点击回调改为优先读取 `res.preview?.captureKey` / `res.preview?.prompt`（兼容顶层回退），并补齐 `res?.ok === false`、无校验键与网络异常时的明确状态提示，解决预览框空白且实拍按钮必现「请先实时预览提示词」卡死问题。
- **面板缓存三同步**：`web/panel-2.1.9.js` 同步升级为 `web/panel-2.1.10.js`。

## 2.1.9 — 2026-12-03（修复跨扩展条子回执去重刷盘与面板版本号同步）

- **按 `id` 去重 `life-spend-settled.json` 回执并避免无变更重复落盘（`src/world.ts`、`test/phase2-systems.test.mjs`）**：
  - `LifeWorld.writeSpendSettled()` 对既有回执按 `id` 归并去重（仅在有新条子或状态变更时落盘），配合 `coopani-world-journey@2.15.5` 夜间活动与跨节拍联动修复，确保旅途酒店冲澡/泡澡等真实清爽与心情写入且不再在回执文件里重复堆积同 `id`。
- **面板缓存三同步**：`web/panel-2.1.8.js` 同步升级为 `web/panel-2.1.9.js`。

## 2.1.8 — 2026-12-03（鱼市街生鲜/工坊摆摊纠偏与买回入仓、茶饮途中限量回精+过劳预警、日租流水与家园排版/生图修复）

- **修复「鲜鸡蛋变手作文创」与旧摊分类展示纠偏（`src/farm.ts`、`src/world.ts`）**：
  - `src/farm.ts` 新增 `isProduceItemName()` 识别全量 `SEEDS` 与农牧生鲜产出（排除熟食/工坊品名），`inferStallCategory()` 优先将生鲜产物归入 `produce` 而不再落入默认 `craft`；
  - `LifeWorld.decorateStallForUi()` 同步对远端旧摊位中 `category === 'craft'` 且属农牧生鲜的条目（如 `鲜鸡蛋`）纠偏展示为 `produce` + `鲜蔬`。
- **修复「拍立得木框风光摆件 `饱+59 娱+23`」与买方入作品仓（`src/bridge.ts`、`src/world.ts`、`web/panel-2.1.8.js`）**：
  - 前后端统一为单源 `defaultStallEffects(price, category?)` / `resolveStallEffects(..., category?)`：对 `craft`/`photo`/`writing`/`music_media`/`art_print` 五类非食用商品严禁生成 `food`，只按预算生成 `fun`/`social`/`knowledge`；
  - 挂摊命中 `WORKBENCH_RECIPES` 或非食用分类未传 `effects` 时自动按品类填充合法非食效果，且 `decorateStallForUi()` / `renderStallRow()` 对工坊成品直接透出真实工坊 Buff 摘要；
  - `life_buy` 从远程鱼市街买到工坊成品时不再当场吃掉加饱腹，改为按【良品】写入 `workOutputs` 作品仓，可通过 `life_item_use` 自用触发真实 Buff 或摆入荣誉展示柜。
- **茶饮便携饮品限量途中回精 +15 & 开活/开考过劳落点预警（`src/item-effects.ts`、`src/recipes.ts`、`src/state.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）**：
  - 茶饮焙香台 4 款便携饮品（`蜜桃蓝莓冷萃果茶`、`肉桂焙香燕麦暖拿铁`、`枇杷金桔润喉膏`、`杨梅紫葡萄手工果醋`）支持在 `life_item_use` 时触发 `+15` 提神回精，硬锁定「同一班 `activity` 限 1 次 + 4 小时全局冷却」；
  - `applyWork()` / `applyCert()` 开活/开考前自动按 `perMin.energy × minutes` 预估收工精力，低于 `18`（逼近 `15` 过劳线）时追加过劳预警与应急提示，`life_work({})` 候选列表同步标出高风险项。
- **修复家园网格溢出、每日房租补记账、生图 `outfit`/`room` 与服务端分类扩展（`web/panel-2.1.8.js`、`src/state.ts`、`src/world.ts`、`src/prompt-modules.ts`）**：
  - 面板升级为 `web/panel-2.1.8.js`：`.lf` 增加 `overflow-x: clip; max-width: 100%`，`.lf-plots` / `.lf-grid3` 改用 `minmax(min(..., 100%), 1fr)`、`.lf-card`/网格子项设 `min-width: 0`、`.lf-fx-pill` 允许换行；
  - `advance()` 与 `settleCompleted()` 将每日自动房租（按 `own` / `allowance` 拆分，`source: 'life_rent'`）及菜地/牧场日租补记进 `life-ledger.jsonl`；
  - 修复 `src/world.ts` `HOME_ROOM_LABEL.living_room` 笔误消除 `room: undefined`，并改 `skipOutfit: false` 保留模块化提示词模式下的文字 `outfit` 注入（`src/prompt-modules.ts` 同步声明穿搭优先级）。

## 2.1.7 — 2026-12-03（跑步锻炼 4h 冷却与每秒体质进度条、睡眠状态显眼前缀）

- **跑步锻炼 4 小时冷却 & 按分钟/秒连续涨体质与实时进度条（`src/state.ts`、`src/world.ts`、`describe.json`、`web/panel-2.1.7.js`）**：
  - `ActiveTask` 新增 `fitPerMin`，`workout`（45m/+3 体质）与 `swim` 改为与 `study` 一致按流逝分钟连续结算收益，中断不再白忙一场；
  - `workout` 完工（或干满 ≥5 分钟中途取消）记录 4 小时冷却 `workoutLastAt`，冷却期内禁止重复锻炼并提示剩余冷却时间；`snapshot()` 补透 `activity.from/until/fitPerMin/knowPerMin/gainLabel/gainTotal/gainPerSec`、`workoutCooldownMinutes` 与 `travelWorkout`；
  - 对齐 `journey` 在途步行/骑行：赶路期间停止静态体质衰减，改按 `+0.35/时`（walk 封顶 3）/ `+0.25/时`（bike 封顶 2.5，高频 tick 下保持浮点精度）实时累进并记入 `travelFit`；抵达条子自动扣减在途已得防双倍算账，长途步骑/酒店健身（`fitnessDelta >= 2`）同步触发 4h 冷却；
  - 面板文件升级为 `web/panel-2.1.7.js`（绕开浏览器 `immutable` 缓存），6 个主面板顶栏均挂载 `bindLiveTicker`（含到点刷新防重复节流）每秒刷新活动/睡眠/在途步骑进度条与「🏃 锻炼冷却」；
  - 修复 `splitOutfitTokens` 误切「和服」「加绒卫衣」「百搭白T」，并将聊天/状态里的睡眠唤醒钟点统一对齐 `Asia/Shanghai`。
- **睡眠明确状态提示与聊天前缀规范（`ENV_PROMPT.md`、`src/state.ts`、`src/world.ts`、`web/panel-2.1.7.js`）**：
  - `ENV_PROMPT.md`、`envPromptVars()['life.state']`、`life_status`、`life_act(sleep)`、`asleepRefusal()` 及交接快照统一要求：只要仍在睡，回复对方时必须在消息最开头带上 `[💤 睡眠中 · 约 HH:mm 醒] ` 状态前缀，避免用户误以为桌宠卡死或坏掉；
  - 面板状态灯「过日子」在睡眠期间同步显示 `💤 正在安睡（约 HH:mm 醒）· 睡着不是故障，可直接对话叫醒`，吸顶睡眠条标明 `[💤 睡眠中]` 与每秒倒计时。

## 2.1.6 — 2026-12-02（全面适配深色模式、修复旅行账本筛选、重构工具与专业装备分组卡片）

- **深色模式全界面兼容（`web/panel-2.1.6.js`）**：
  - 面板文件升级至 `web/panel-2.1.6.js`（绕开浏览器 1 年 `immutable` 缓存）；
  - 将吸顶顶栏、睡眠紫条、状态徽章、鱼市街 8 类彩色标签、品质角标、城市特产金卡、双栏信箱及弹窗样式全部提取为语义 CSS 变量，同时响应系统 `@media (prefers-color-scheme: dark)` 与宿主显式暗色标识（`color-scheme: dark` / `data-theme="dark"` / `.dark`），并移除信箱自身名片的浅色内联样式。
- **修复旅行账本筛选与旧版流水归属（`src/world.ts`、`src/ledger.ts`、`web/panel-2.1.6.js`）**：
  - `panelSnapshot().journey` 补透 `cityId`；`settleSpendRequests()` 旧版 `life-spend/` 分支改走 `appendLedgerV2` 并补全 `travel_basic` 分类与 `tripId`；
  - `summarizeLedger(..., { range: 'current_trip' })` 与面板「旅行账本」标签严格过滤非旅途流水，且同时兼容旧版无 `tripId` 的 `journey` / `travel_*` 账目与在家回看旅行账本。
- **工具与专业装备清单改版（`web/panel-2.1.6.js`）**：
  - 「生计 → 工具与专业装备」去掉杂乱胶囊堆叠，改用响应式卡片网格与四大分组（`生活与通用工具`、`轻载具与代步`、`音乐器材`、`美术画材`），直接展示装备价格/已购/待保养状态、用途说明及保养进度。
- **修复零花钱与基础生活消费账本账户错标为「自有」（`src/ledger.ts`、`src/state.ts`、`src/world.ts`）**：
  - `giftCash` 零花钱赠与流水改用 `appendLedgerV2` 落为 `allowance`（面板标签显示「零花」），并在 `normLedgerRecordV2` 读取历史 `user_gift` 记录时自动纠偏；
  - `life_act`（看病/饮食等基础生活消费）、`life_buy`（早市买菜）与 `applySpend`（旧版旅途花费）改为按 `debitWallet` 实际扣款拆分记录 `allowance` / `mixed` / `own`。
- **考证接入六大学识（方案 A）、九大手艺说明澄清与 `applyLearn` 映射修复（`src/jobs.ts`、`src/recipes.ts`、`src/state.ts`、`src/world.ts`、`web/panel-2.1.6.js`）**：
  - 16 张证书按所属领域绑定六大学识 `domain`，新增 `certPrepScore(knowledge, domainKnowledge) = knowledge + domainKnowledge × 2`，同步打通 `applyCert`、月度复核、`buildCareerOverview()` 与面板考证卡（展示 `主修 <领域>(x) · 备考分/门槛` 与计算公式提示）；
  - 生计页「九大手艺熟练度」副标题补清定位说明（出工与实操培训积累，提升该领域日薪与四档品质出率）；修复 `applyLearn()` 中 `kdMap` 残留旧键 `agri/care/tech/service` 的映射错位，对齐现行九大手艺键。

## 2.1.5 — 2026-12-02（线下限时考证、出工取消三档规则、服饰多部位混搭与上传恢复、学识/账本/Hub 改名修复）

- **考证改线下限时考、旅途停接本地零工 & `life_work`/`findJob` 收紧**（`src/jobs.ts`、`src/recipes.ts`、`src/state.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）：
  - 16 项证书补齐真实考试时长（`45–240` 分钟），新考证仅限常驻家本地线下报考且精力 `>= 15`，开考进 `activity` 后由 `advance()` 到点结算结果、推送 `life.cert_result` 通知与回忆/五维心情；在途/旅居仅支持 `action="renew"` 线上续期，移除 `toolCert` 不可达分支，并在 `describe.json` / `ENV_PROMPT.md` 同步修正规则描述；
  - 收紧 `jobAllowedAt` 在 `staying` 阶段仅允许 `anywhere || destination` 并拦截外地期间未收录的本地零工；修复 `life_work` 在外地或上份活不适用于当前地点时不填 `what` 引发拒绝死循环；`findJob` 子串兜底改为结尾匹配，避免把「电工师傅来修灯」「看店里新到的书」误判成职业；
  - `applyAct('cancel')` 调整出工取消三档规则：不满 5 分钟误接全额退回垫资并释放当天名额、无惩罚心情；5–29 分钟不发工钱但释放当天名额；满 30 分钟按 60% 结算并锁定当日出工名额。
- **恢复鱼市街 8 类彩色标签、穿搭自由搭配（多部位）与参考图上传**（`src/library.ts`、`src/world.ts`、`describe.json`、`web/panel-2.1.5.js`）：
  - 面板文件升级为 `web/panel-2.1.5.js`（绕开浏览器 1 年 `immutable` 资源缓存），恢复 `.lf-cat-pill[data-cat="..."]` 8 类分色标签并更新顶部架构注释；
  - `outfits` 参考库升级为 10 个服饰部位（`set` 整套与 `top`/`bottom`/`outerwear`/`shoes`/`socks`/`scarf`/`headwear`/`bag`/`accessory`），参考图上限提升至 4 张；修复 `CAT_LABELS.scenes` 错写成 `backgrounds` 的计数 bug，恢复 1–4 张参考图拖拽/文件选择上传、缩略图预览、条目编辑与 `clearImages`；
  - `composeVisualPrompt` 在部分单品命中参考库时，追加保留未入库单品（如鞋子/耳饰），避免静默消失。
- **修复学识 UI 零值、Hub 改名同步、自身名片与账本 40 条截断**（`src/hub-client.ts`、`src/ledger.ts`、`src/state.ts`、`src/world.ts`、`web/panel-2.1.5.js`）：
  - 面板学识卡对齐后端真实字段 `unspentPoints`、`allocated`、`activeCourses`（`name`/`sessionsTotal`），并在 `uiV2.courses` 改读 `activeCourses`；
  - 新增 `hubPatchMe` 与单一同步路径 `syncHubDisplayName`（`maybeSyncHubDisplayName` 带 5 分钟退避与 `generation` 校验，信箱刷新即时重试），并在信箱页展示当前宠物的 `我的 Hub 名片`、ID 复制按钮与错误告警；
  - `readLedger()` 补齐 `.reverse()`、`buildLedgerView()` 返回倒序 `recent`（最新 200 条），面板流水同步展示最新账目与 `mixed` 混合账户标签。

## 2.1.4 — 2026-12-02（完整还原厨师 45 道菜谱与 56 项工坊真实原料/辅料费展示）

- **完整还原厨师做菜系统面板（`web/panel-2.1.4.js`）**：
  - 在「生计 → 厨房菜谱与七大工坊 → 🍳 厨房·菜谱与茶饮」中于茶饮焙香台前完整恢复 45 道菜谱渲染、5 档筛选（全部 / 材料齐可做 / 零门槛简食 / 厨师招牌菜 / 宴席硬菜）、证照与厨具门槛条（厨师证、健康证、茶艺咖啡证、小烤箱、咖啡器具）、储物篮原料汇总与带品质徽章的成品菜格，完整列出油盐费、耗时、建议摊价、食用收益、解锁门槛及所需原料 `have/need`。
- **修复七大工坊 56 项产出卡片字段错配（`web/panel-2.1.4.js`、`src/recipes.ts`、`src/world.ts`）**：
  - 纠正原卡片错读 `w.matCost` 并错写成「垫资 ¥0（ownCash）」的问题，改回读取真实 `w.materialCost` 展示 `辅料费 ¥...（自有）· 精-... · ...分 · 建议摊价 ¥...`，补齐解锁状态徽章、门槛、储物篮原料 `have/need`（无原料项明示仅耗辅料费与精力）、笔记说明，以及顶层 `w.portable` / `w.displayableInCabinet` 徽章；
  - `evaluateWorkbenchRecipe()` 将学识门槛英文 domain 映射为中文（如 `厨艺学识 ≥ 15`），`buildCareerOverview()` 与 `src/world.ts` 接入 `getMergedRecipes(...)` 同步透出创意工坊扩展配方。

## 2.1.3 — 2026-12-02（五维心情动态联动、意向与软节律显化、未遂想头自记）

- **五维心情动态演化与主导情绪词（`src/mood-facets.ts`、`src/state.ts`、`src/world.ts`、`web/panel-2.1.3.js`）**：
  - `clampMoodVal` 精度由 `0.1` 提升至 `0.0001`，避免 1 分钟级时间推进的微幅漂移与自然回落被吞掉；
  - 新增 `driftMoodFacetsFromBody` 与 `actMoodFacetDelta`，随饱腹/精力/清爽/社交、忙碌状态、睡眠唤醒原因、考证（`applyCert`）、消费（`applySpend`）、搬家与活动收尾动态联动；
  - `panelSnapshot().moodFacets` 新增 `dominantLabel` 与 `dominantTone`，面板标签随真实主导维与色调切换。
- **意向与软节律卡显化修复（`src/rhythm.ts`、`src/world.ts`、`src/state.ts`、`web/panel-2.1.3.js`）**：
  - `buildRhythmUiSnapshot` 同时返回 `summary` 与 `summaryText`，并在 `mode === 'off'` 时展示 `🍃 软节律：自然随缘...`；
  - 面板拆开「长期目标 goal」「生活想头 want」「环游心愿」展示，避免 `journey.wishes` 挤占生活想头；
  - `envPromptVars()['life.has']` 列出具体意向与节律微催促，`day:work` 判定补全 `!hasNonPlaceWant`，`applyBuyHomeItem` 与 `applyEnrollCourse` 在自有资金不足时自动记入 `w-auto-*` 想头。

## 2.1.2 — 2026-12-02（修复跨夜睡眠被前置扣费覆盖、鱼间信箱时间序兜底及 5 项 UI/报价小修）

- **修复跨夜睡眠恢复被旅途扣费/委托退费提前吞掉**（`src/world.ts`、`src/state.ts`、`src/ranch.ts`）：`tick()` 与 `settleBeforeToolInner()` 改为先执行 `advance()` 推进时间与睡眠结算，再执行 `settleSpendRequests()` 与 `broadcastLife()`；`settleSpendRequests()`、`applySpend()` 与 `tick()` 前置呼出的 `refundExpiredErrand` / `postNeighborFarmErrand(..., { touchUpdatedAt: false })` 不再在 `advance()` 之前将 `updatedAt` 强推到 `now`，彻底杜绝重启瞬间因先结算旅途住宿条子而吞掉整夜精力恢复的问题。
- **修复 Hub 鱼间信箱客户端消息顺序兜底**（`src/hub-client.ts`、`web/panel-2.1.2.js`）：`hubGetMessages()` 与信箱面板在收到服务端消息列表后按 `createdAt` 升序（无效时退回 `Number(id)` 升序）兜底重排，兼容未同步热更的旧版总服返回。
- **合并 5 项界面与报价细节优化**（`src/state.ts`、`web/panel-2.1.2.js`）：
  - `MoveQuote` 与 `quoteMove()` 源头补齐 `canAfford: short === 0`；
  - `d.journey.wishes` 统一经过 `intentText()` 提取文本（兼容 `{ name }` / `{ cityName }` 对象），防止渲染报错或 `[object Object]`；
  - CSS `.lf-move .lf-chip, .lf-vital .lf-chip` 锁定 `white-space: nowrap; flex: 0 0 auto;`，避免「现居」等状态胶囊被挤成圆块；
  - CSS `.lf-chips .lf-chip, .lf-form-row .lf-chip` 限制 `max-width: 100%` 并允许长句换行，防止「说好了」等长承诺胶囊溢出卡片；
  - 成长页六大学识卡缺省 `lastActiveAtMs` 时诚实显示「未知」，不再假装「活跃」。

## 2.1.1 — 2026-12-02（修复住处搬迁按钮误锁、意向对象 `[object Object]`、主城与旅行出发地混显、GPT 参考图上传）

- **修复住处搬迁按钮误显「自有资金不足」**（`src/world.ts`、`web/panel-2.1.1.js`）：`moveQuotes` 从 `quoteMove()` 读取的是 `ok` 而面板读取了 `q.canAfford`，导致自有资金充足时按钮依然灰显「自有资金不足」；现已补齐 `canAfford: q.ok` 并在面板双向兼容 `canAfford ?? ok`。
- **修复「她的意向与软节律」渲染 `[object Object]`**（`web/panel-2.1.1.js`）：`habits` / `watches` / `wants` 为对象数组，现统一提取 `what`（含 `habit` 时段与 `want` 长期标识）后再渲染胶囊。
- **修复「生活 × 旅行与近况」常驻主城串成上次旅行城**（`web/panel-2.1.1.js`）：`常驻主城` 严格以 `d.town.name` 为准不再被环游 `j.homeName` 覆盖；二者不一致时单独提示 `环游出发地：...（与主城不一致，可在环游设置 homeCity 同步）`。
- **支持 OpenAI / GPT 图像模型（`gpt-image-*` / `chatgpt-image-*`）带参考图生图**（`src/photo-gen.ts`）：有参考图时改走 `POST /images/edits` 发送 `multipart/form-data`（单图 `image` / 多图 `image[]`，不传不兼容的 `response_format` 与 `watermark`）；若中转站不支持 `edits` 返回 400/404 则优雅退回 `/images/generations` 并标记 `refsDropped`。

## 2.1.0 — 2026-12-01（文化艺术系与 7 座工坊 56 项产出 + 统一 Buff/心情引擎 + 原生生活生图与模块化提示词 + 芦苇色 6 主导航 UI V2）

- **芦苇色 6 主导航可扩展界面重构（`src/ui-v2.ts`、`src/world.ts`、`web/panel-2.1.0.js`）**：
  - 按芦苇色系 Design Tokens（`#F4F6F1` 浅苇底色、`#FCFDFB` 卡片、`#56755B` 苇绿主色、`#9A7434` 琥珀金自有资金、`#3D757D` 青蓝零花钱、`14px` 基准字号与等宽数字）重构为「此刻 / 家园 / 生计 / 成长 / 信箱（独立双栏）/ 扩展」6 大主导航，保留 5 个旧版 `panelId` 升级兼容别名（`wants` / `relation` / `market` / `diary` / `library`）与 `panelNorm` 归一化。
  - 三区吸顶顶栏分离「此刻所在（`currentPlaceLabel`）」与「常驻主城（`homeTownLabel`）」，补齐睡眠与活动全宽倒计时进度条、通用阅览弹窗（`ArtifactViewerModal`）及 4/5 期声明式只读插槽（`overview_widgets` / `home_room_extra` / `ledger_asset_extra` / `extensions_official`，无任何 `ENV_PROMPT.md` 污染）。
  - 诚实明确面板操作边界：日常工作/作息/考证/进修全只读，允许用户手点搬家与跨城迁居、农牧场代劳打理、发零花钱、生病每日照料、相册与照片墙管理、素材库管理、提示词模块草稿审阅与信箱已读/刷新。
  - 实机交互与本地化修缮：置顶「本城特色职业与城市限定特产」高亮专区及 `城市特色职业` 筛选、资质/九大手艺网格/折叠装备三分区重整、删除「成长→社交」重复信箱摘要、恢复农牧科普说明与真实天数（`growHours/24`、`matureHours/24`）、12 项原「芦花塘」工坊产出与堆肥更名为兰州/黄河/金城特色名称（旧名全部保留在 `aliases` 兼容老档），并修复菜地已施肥状态（`p.fertilizer`）、鱼塘精料 ID（`feed_pond_pellet`）、16 证持有计数与 `.lf-mkt-head` 布局。
- **原生生活留影、独立相册与模块化提示词系统（整合 `frost77r` 1.3.4 思路）**（`src/photo-gen.ts`、`src/photo-book.ts`、`src/prompt-modules.ts`、`src/image-backend.ts`、`src/world.ts`、`web/panel-2.1.0.js`）：
  - 新增 `life_photo`、`life_prompt_modules` 工具与 `dataDir/life-photos` 独立相册；支持参考图按主题过滤（仅人物面部参考，防服饰参考串穿）、客厅照片墙联动与旅途自动让位（默认 `imageEnabled: false` 不偷扣费）。
  - 水印裁切对齐环游世界「按能力判」口径：抽出 `isNoWatermarkLifeBackend` / `shouldCropLifeWatermark`，豆包方舟与千问在 `imageWatermark: 'auto'` 下不再白裁底部 8% 画面。
  - `bridge.ts` / `world.ts` / `web/panel-2.1.0.js` 完整消费环游广播的 `destinationCity`、`transportMode`、`cityArchetype`、`climateBand`、`seasonTag`、`weatherCode`、`upcomingTripDays` 等上下文语义。
- **7 座职业工坊 × 8 项 = 56 项产出与统一 Buff / 五维心情引擎**（`src/item-effects.ts`、`src/recipes.ts`、`src/farm.ts`、`src/workshop.ts`、`src/knowledge.ts`、`src/state.ts`、`life_item_use`）：
  - 新增 `music_studio`（声乐录编台）与 `art_atelier`（丹青画案）并将既有 5 座工坊扩编至每座 8 项；落地四大 Buff 槽位同槽覆盖、最多同时生效 2 个临时 Buff、与家居合并全球硬上限、四档品质联动、`portable` 旅途携用及 `lr_cabinet_honor` 展柜锁定。
  - 摆摊扩充至 7 大赛道（新增 `music_media` 音像曲谱与 `art_print` 画作印品）；出工副产直接对接统一使用、Buff 与展柜体系。
- **101 项职业 × 16 证 × 六大学识 × 12 研修班 × 45 件全屋家具与双钱包**（`src/jobs.ts`、`src/home-decor.ts`、`src/wallet.ts`、`src/ranch.ts`）：
  - 完成方案 1–3 期全量拓展（`ownCash` 与赞助钱包隔离、`ranchPenView.nextCycleHours` 标注已育成禽畜持续产蛋产奶倒计时）。
  - 面板严格同步至 `2.1.0` + `web/panel-2.1.0.js`（补齐 `now` / `career` / `library` 新功能引导区与 `market` 七大赛道）。

## 1.8.1 — 2026-11-29（修：在家接不到活，还被告知「你不在常驻家里」）

> 读者来信：「回到常驻城市后 `life_work` 一直提示『你现在不在常驻家里』，
> 但 `life_status` 显示在家（兰州）、`journey_now` 也说在家休息 —— 两个模块判断打架。」

- **状态没有打架，是那句话反了**。`place` 本来就有三档：`home`（本地）/ `destination`（外地短活）/ `anywhere`（随地可接）。
  在家想接一份**外地短活**时，`jobGate` 落到兜底文案上，说成「你现在不在常驻家里」—— 而人明明在家。
  这种「状态没错、理由错」的写法最贵：读者照着它去清 `lodging`、改城市 id、全文检索文案，全白费。
  现在按 `place` 分开说：在家接不到的那份活说「**它是外地的短活，得等出门到了别的城**」；在外地接不到的说「**只能在家那头接**」。
- **「发传单」改回本地零工**（`place: 'home'`）。它从 0.11.0 重建职业表时被定成 `destination`，而它是最典型的本地零工 ——
  这次来信点的就是它。改回来之后，在家可接的活从 53/69 变成 54/69。
- **不填 `what` 时的列表多一句交代**：在家会额外说明「另有 N 项外地短活（发传单、端盘子这类），
  得等出门到了别的城才接得到」—— 否则那 17 项在他眼里等于不存在，或者以为列表坏了。
- **测试**：新增 `test/work-place.test.mjs` 4 条（发传单在家可接、外地短活的说辞不含「不在家」、
  本地活在外地的说辞、在家可接占比 ≥70% 防将来又批量改错）。

## 1.8.0 — 2026-11-28（35 种植 × 20 养殖 × 45 三档菜谱 × 20 工作台 × 69 职业四维成本 × 双城街市与 14 项特产）

- **植物与农牧场扩充**（`src/farm.ts`、`src/ranch.ts`）：
  - `SEEDS` 由 18 种扩充至 35 种（零鱼虾蟹贝字样），新增 `craft_mat` 承接非食手作原料并严格与可食用下厨/鲜蔬摆摊隔离；打通自制有机花肥在播种与浇水环节缩短 15% 熟期的闭环。
  - `ANIMALS` 由 4 种扩充至 20 种，城郊农牧场调为 `+3禽/+3畜/+3鱼`，温和冷链换购与生态采集替代屠宰文案；自动起塘排除持续副产类，`fish_bait` 优先抵扣鱼塘饲料。
- **三档菜谱、五大工作台与 14 项城市特产**（`src/recipes.ts`、`src/town-life.ts`、`src/world.ts`）：
  - `RECIPES` 扩充至 45 道（家常简食/厨师招牌/宴席硬菜三档，含兰州/北京风味），消解特产 `lily_dry` 与 `chestnut` 引用；新增 20 项五大职业工作台配方并打通 `life_cook(action="workbench", mode="use"|"store")` 与 `life_stall` 摆摊直销。
  - `streetWindowOf` / `marketCatalogOf` / `buildDreamSlice` 支持兰州/北京双城风味（在途不泄漏目的地城市），新增 14 项城市特产与 `life_buy` 购置/享用、摆摊联动。
- **69 职业四维成本与面板升级**（`src/jobs.ts`、`src/state.ts`、`web/panel-1.8.0.js`）：
  - 新增 19 个职业（含兰州/北京限定，修复常驻城限定口径与在途拦截），落齐耗材垫付、9 项装备定期保养（含 `life_learn(action="maintain")` 与 `vehicle_car` 提示）、跨自然日连续劳作提醒与 30 天证书轻续期费。
  - 面板同步升级为 `web/panel-1.8.0.js`（新增农牧自制工坊台页签、运营车辆保养状态、宴席菜谱筛选与特产总览，保持只读与三同步）；并在主面板 `now` 底部新增默认收起的支付宝二维码资助折叠栏（按需通过 `sponsorQr` 加载 `assets/sponsor-alipay.jpg`）。

## 1.7.0 — 2026-11-28（50 职业含医疗系 + `see_doctor` 就医 + 30 天证书复核 + 31 项城镇 Buff + 高德天气直连 + 经济调优与总服一键填入）

- **50 职业、14 张证书、8 件装备与医疗就医闭环**（`src/jobs.ts`、`src/town-life.ts`、`src/state.ts`、`describe.json`、`web/panel-1.7.0.js`）：
  - 职业表扩充至 50 项（新增 `pharmacy_clerk`、`clinic_assistant`、`rehab_therapist`、`community_doctor` 4 个医疗康复岗与手冲咖啡/园艺修剪/导游等岗，补齐 `greenhouse_helper` 产出目录），证书增至 14 本（新增 `茶艺咖啡证`、`园艺花艺证`、`导游证`、`执业医师证`），装备增至 8 件（新增 `coffee_kit`、`garden_kit`）。
  - 新增 `see_doctor`（去社区诊所看病开药，45 元 / 持 `执业医师证` 或 `护士执业证` 30 元，每日限 1 次，生病静养期间特许出门并缩短 18 小时病程）。
  - 启用证书 30 天月度见识核验（`certVerifiedAt`）：第 25 天见识不足触发 `life.cert_warn` 预警，第 30 天仍不足触发 `life.cert_revoked` 吊销证书并同步重置对应固定职业（防省略 `what` 无证续领高薪）；老档升级自动从 `now` 起算并给大离线 5 天补救宽限期。
- **31 项城镇 Buff 全链路接入与经济再平衡**（`src/jobs.ts`、`src/state.ts`、`src/loan.ts`、`src/farm.ts`、`src/recipes.ts`、`src/world.ts`）：
  - 全链路落地 `food_cost_mult`（含 `cafe`）、`travel_fare_mult`（写入 `life-public.json.townBuffs` 供环游打折）、`equip_price_mult`（含清单与面板报价对齐）、`study_know_mult`、`train_exp_mult`、`cert_pass_bonus`（双端统一 `[-0.3, 0.3]` 夹紧）、`quality_luck_bonus`（同时作用于出工与 `life_cook`）、`stall_price_mult`、`energy_decay_mult`、`sick_recovery_mult`（按病症本轮真实存续时长折算）、`fit_gain_mult`、`crop_grow_mult`、`loan_rate_mult`、`social_mood_bonus`、`photo_mood_bonus`。
  - 调整四档日薪为 `100–120` / `165–195` / `260–310` / `380–450`，下调新小区/别墅月租金为 `2200` / `5400`。
- **高德天气直连复用 `JOURNEY_AMAP_KEY`、生病主语锚定与总服一键填入**（`src/definition.ts`、`src/config.ts`、`src/bridge.ts`、`src/world.ts`、`ENV_PROMPT.md`、`README.md`、`web/panel-1.7.0.js`）：
  - 天气新增 `amap` 模式并支持 `auto` 通过宿主 `ctx.secret` + `process.env` 复用 `LIFE_AMAP_KEY` / `JOURNEY_AMAP_KEY`（非致命错误与中文城名均支持 `district` 转 6 位 `adcode` 回查与缓存）。
  - 锚定感冒/过劳文案主语为「你自己」，消除与用户身体状况混淆；面板升至 `web/panel-1.7.0.js`（三同步），在未连总服时提供地址展示、「复制地址」与「一键填入总服」。

## 1.6.4 — 2026-11-28（Hub v1 注册幂等自愈与超时加固 + `normHubUrl` 双端对齐）

- **Hub v1 首次注册超时丢包幂等自愈**（`src/hub-client.ts`、`test/hub-v1.test.mjs`）：
  - 将 `POST /v1/core/pets/register` 请求超时由 `5000ms` 放宽至 `15000ms`，降低跨境链路首注册超时的概率。
  - 引入 `<dataDir>/coopanion-hub-claim.json`（24 小时 TTL、原子写）持久化当次 `claimSecret`，并在注册请求体中附带 `claimSecret` 及请求头 `Idempotency-Key`，配合 Hub 总服在服务端已落库但响应超时/丢包形成未使用孤儿账号（`last_used_at IS NULL`）时安全完成原位认领自愈；仅在 `coopanion-hub-auth.json` 原子写盘成功或并发自愈成功后清除待认领文件。
- **`normHubUrl()` 与环游世界双端规范化对齐**（`src/config.ts`、`test/hub-v1.test.mjs`）：
  - 对齐 `coopani-world-journey` 的 `normalizeHubUrl()` 规则：去除零宽字符、全角空白与外层引号/括号，自动补全 `https://` 并拒绝非 HTTP(S) 协议，主机名小写化并剥离默认端口 `:443`/`:80`，同时剥除 `/v1(/...)`、`/health`、`/sight(/...)` 与尾斜杠，防止双开共用 `coopanion-hub-auth.json` 时因 URL 格式细微差异命中失败触发重复注册。
- **面板缓存三同步与回归测试**（`web/panel-1.6.4.js`、`package.json`、`test/hub-v1.test.mjs`、`test/stage23.test.mjs`）：
  - 面板升级为 `web/panel-1.6.4.js` 并同步 `package.json` 版本号与 `cortico.webUiClient`；补齐 `normHubUrl` 对齐与超时丢包后自愈回归用例。

## 1.6.3 — 2026-11-28（心情机制显性化 + 30 职业/5 专属工坊/四档产出品质 + 生病静养与每日照料 + 联动与审计修复）

- **好心情/坏心情与她惦记的内容显性化**（`src/state.ts`、`src/town-life.ts`、`src/world.ts`、`web/panel-1.6.3.js`）：
  - `moodSummary()` 收口为心情效果唯一真源（清除未消费的死字段），混合好坏心情时统一按净权重计算倍率与文案说明：正向（`1.04x` / `1.08x`）提高工作报酬、学习效率与休息回复，负向降低社交/动作回复效率；在工作结薪、学习、休息与面板中直出心情影响标签。
  - 扩充「她惦记的」常态与意向表达密度，合并展示主动留意事项、想买/想办目标、想去城市（接 `journey-public.json`）、悬着未决与已约定事项。
- **30 职业扩容、熟练度倍率与四档产出品质**（`src/jobs.ts`、`src/town-life.ts`、`src/farm.ts`、`src/recipes.ts`、`src/state.ts`、`describe.json`）：
  - 职业表由 20 扩至 30 个（零鱼/海鲜词守卫），考证目录新增「摄影证」（共 10 张证），同步更新 `describe.json` 与 `ENV_PROMPT.md`。
  - 工作引入熟练度倍率 `skillPayMultiplier()`（`1.0x → 1.5x`）与四档产出品质（`普通 / 良品 / 精品 / 臻品`）：高熟练度提高时薪与高品阶概率，摆摊与存菜按品质折价/增益；下厨 `applyCookRecipe()` 与存菜 `CookedDishItem` 同步品质分级并优先取用高品质菜肴。
  - 「职业与工坊」面板（`web/panel-1.6.3.js`）升级为 5 个只读工坊子页签（`烹饪 / 摄影 / 手作 / 写作 / 驾驶与执照`），统一展示熟练度、倍率与最近高品质产出。
- **生病静养系统与每日照料闭环**（`src/state.ts`、`src/world.ts`、`web/panel-1.6.3.js`、`test/stage23.test.mjs`）：
  - 新增 `overwork`（连续高强度劳累触发，36 小时）与 `cold`（受凉，72 小时）生病静养状态，与 `injury` 等共同接入统一 `sickRefusal()` 门禁：生病期间禁止出工、考证、出门与逛集市，仅允许在家照料菜园/牧场或休养；离线追补期间触发并走完的 `overwork` 会记入 `pendingNotices` 提醒。
  - 新增 `applyUserCare()` 与「此刻」面板每日照料卡片（每日 1 次：吃药 / 炖汤 / 陪护，加速恢复；多病症并存时仅当全部清空才宣告痊愈），广播 `life-public.json` 增加 `sickUntil` / `sickReason` 供 `journey` 联动拦截；修复照料按钮回调误写 `apply(res)` 导致 `ReferenceError` 的 P0 缺陷，并用无头 DOM 真点击守卫。
- **跨城与发版校验修复**（`src/bridge.ts`、`web/panel-1.6.3.js`、`test/hub-v1.test.mjs`、`test/smoke.mjs`）：
  - 面板 `web/panel-1.6.3.js` 与 `package.json` / `cortico.webUiClient` 完成 1.6.3 三同步，补齐 8 街加权平衡与全量回归用例。

## 1.6.2 — 2026-11-27（兰州 8 条街道加权平衡扩容 + 体质街道双边倍率 + 打工开工街道快照）

- **兰州街道扩容至 8 条并按加权预算平衡**（`src/bridge.ts`、`test/stage23.test.mjs`、`sight-cf/src/worker.js`）：
  - 保留张掖路（社交主页 `+15%`）、皋兰路（见识主页 `+15%`），将南滨河路转为体质主场（`fit +15% / energy +5% / clean -10%`），雁滩路调整为精力主场（`energy +15% / food +5% / work -10%`），新增正宁路（饱腹主场 `food +15% / fun +10% / clean -10% / fit -5%`）、庆阳路（工钱主场）、甘南路（娱乐主场）与安宁西路（清爽主场），实现 8 条街 × 8 项属性一对一主场分工，加权净分全部收敛在 `12.0 ~ 14.5` 走廊且无 `work > 0 && energy > 0` 组合。
- **街道 `fit`（体质）双边倍率接入与防切街套利快照**（`src/bridge.ts`、`src/state.ts`、`src/world.ts`）：
  - `STREET_MOD_KEYS` 新增 `fit`（体质），`advance()` 中锻炼、体力工作与邻里代管涨体质同步乘 `streetGainFactor(sMods, 'fit')`，日常体质缓慢退化同步乘 `streetDecayFactor(sMods, 'fit')`。
  - `applyWork()` 在本地居家开工时将当时街道倍率快照写入 `state.activity.workStreetMods`，防止收工前瞬切高薪街套利。
- **面板缓存三同步与回归验证**（`package.json`、`web/panel-1.6.2.js`、`test/hub-v1.test.mjs`）：
  - `web/panel-1.6.2.js` 补齐 `fit` 中英文缩写/全称标签并完成版本三同步升级；`stage23.test.mjs` 新增 8 街加权净分守卫、`fit` 双边倍率及开工快照防套利单测。

## 1.6.1 — 2026-11-27（城市房价倍率 `rent_mult` 热调控 + 7 项 `_bonus` 数值实装 + 16 项 Buff 全量汉化）

- **城市房价倍率 `rent_mult` 热调控**（`src/state.ts`、`src/world.ts`、`test/hub-v1.test.mjs`）：
  - 以现有四档基准月租（`450 / 1200 / 2600 / 7800`，押二）为基准新增 `rent_mult` 倍率（区间 `0.3`–`5`，实际月租最低 `50` 元），在启动、刷新城镇信息、心跳热更新与迁城时同步当前月租及未完成的攒房租目标，并接入 `life_move`、面板搬家与 `moveQuotes`。
- **原 7 项 `_bonus` 城市 Buff 真实接入数值结算**（`src/town-life.ts`、`src/farm.ts`、`src/ranch.ts`、`src/recipes.ts`、`src/world.ts`）：
  - 产出类：`crop_yield_bonus`、`ranch_yield_bonus`、`fish_yield_bonus` 与 `noodle_craft_bonus`（面食饱腹/娱乐倍率与囤货增产）接入对应农牧收获、挤奶捡蛋与下厨流程。
  - 心情类：`food_mood_bonus`、`craft_mood_bonus` 与 `writing_mood_bonus` 接入下厨/吃喝、手作、学习、写作/手作打工与日记流程。
- **16 项 Buff 全量汉化与面板三同步**（`web/panel-1.6.1.js`、`package.json`、`README.md`）：
  - 补齐 `rent_mult` 与后 5 项职业倍率（`labor_pay_mult`、`social_pay_mult`、`admin_pay_mult`、`driving_pay_mult`、`photo_pay_mult`）的中文标签，并三同步升级面板至 `web/panel-1.6.1.js`。

## 1.6.0 — 2026-11-27（芦花塘信用社微息借贷 + 用户零花钱赠与 + 农牧省略 id 批量照料与傍晚提醒）

- **芦花塘信用社单机微息借贷闭环**（`src/loan.ts`、`src/state.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`、`web/panel-1.6.0.js`）：
  - 新增 `life_loan` 工具（`status` / `borrow` / `repay`，全扩展增至 24 个工具）与三档产品：7 天小额应急金（`0.15%/天`）、14 天进修农牧贷（`0.12%/天`）、30 天置业安居贷（`0.10%/天`）；引入 `interestCarry` 零头结转精确按天算息，小额借款不会虚高扣成至少 1 元/天。
  - 动态授信随住处基数（`300 / 800 / 1800 / 3000`）+ 持证（每证 `+250`）+ 累计工龄（`min(1200, days×30)`）成长，硬封顶 `5000` 元，最多同时背 `2` 笔；`normLoans()` 截断保留 40 笔时优先剔除最早的已结清记录，绝不切掉仍在背的未结清欠条。
  - 到期自动划扣保留 `80` 元生活底钱；不够转 `overdue` 并冻结新借、`travelAllowance` 归 0，此后打工与鱼市街卖摊进账自动抽 `50%` 先抵债直至清零解冻；主动 `repay` 省略 `amount` 且不够清零时同样预留 `80` 元生活底钱尽量先还（显式传 `amount` 则尊重指令按手头现金上限实扣）。
  - 防套利联动：`broadcastLife()` 向 `life-public.json` 写入 `travelAllowance` 时先扣除未还本息；面板保持「芦花塘信用社（只读）」，借还全由她自主决策。
- **用户现金赠与（「给点零花钱」）**（`src/config.ts`、`src/loan.ts`、`src/world.ts`、`web/panel-1.6.0.js`）：
  - 新增热配置 `worlds.life.dailyGiftCap`（默认每日软上限 `500` 元，`0` 不限）与面板 `now` 页签可折叠「给点零花钱」快捷栏；只递钱和留言、绝不代花，单独记入 `money.giftedTotal` 与 `life-ledger.jsonl`（`source: 'user_gift'`），不混入自己挣的 `earned`。
- **农牧场省略 `id` 一键批量照料与傍晚提醒**（`src/farm.ts`、`src/ranch.ts`、`src/world.ts`、`test/stage23.test.mjs`）：
  - `life_farm(action="water")` 与 `life_ranch(action="feed")` 省略 `plot_id` / `pen_id` 时依次为所有待照料地块/栏舍批量浇水喂食；新增傍晚 `farm:care:pm` 兜底提醒与 `life.day` 白天农牧待办提示；同步三同步升级至 `web/panel-1.6.0.js`。

## 1.5.0 — 2026-11-27（接入 Coopanion Hub v1.1 多城联机 + 全新七页签手账 UI + 鱼间私信与扩充文档）

- **Coopanion Hub v1.1 双轨接入**（`src/hub-client.ts`、`src/config.ts`、`src/bridge.ts`、`src/world.ts`）：
  - 新增 `worlds.life.hubUrl` 与 `worlds.life.hubTownId`（均标 `x-hot: true` 支持热更新）；留空 `hubUrl` 时 100% 退回老服 `townUrl` 或纯单机运行。
  - 新增 `src/hub-client.ts`，实现 `<dataDir>/coopanion-hub-auth.json` 跨扩展共享凭据原子读写、`meet-uid.txt` / `life-town-uid.txt` 历史 UID 只读探测认领与 `409 LEGACY_UID_CLAIMED` 防裂号、Bearer 鉴权、`ETag`/`304` 城邦与目录快照缓存、`Idempotency-Key` 买摊/接委托幂等与精确 `eventIds` 收件箱确认。
  - 接入多城迁居（`life_move` 支持 `town` 参数及面板 `now.moveTown`）、城邦公告与专属 Buff（如北京 `writing_pay_mult` 实算入日薪）、跨城摊位特产标注与透明快递费账本明细、`/v1/market/orders/settle` 仅入账 `itemSubtotal`、同城邻里代管委托与跨城 `403 ERRAND_TOWN_MISMATCH` 防护。
  - 新增 `life_mail` 工具（`inbox` / `residents` / `read` / `send` / `relation`）与 `life.social` 主动提醒事件。
- **全面焕新七页签手账 UI**（`web/panel-1.5.0.js`、`package.json`）：
  - 升级面板为 `web/panel-1.5.0.js`（并移除旧版 `web/panel-1.4.5.js`），引入渐变顶部卡片、双列响应式网格与七页签交互增强。
  - 「此刻」支持多城徽标/公告/Buff 展示与一键迁城；「职业工坊」显示当前城邦加成后的预期日薪；「你和它 / 街坊」支持同城街坊与只读鱼间私信收发气泡及标已读；「农牧场与鱼市街」新增全部/本城免邮/特产筛选、跨城运费徽章与自主下架余货/撤回委托；「日志与时间轴」补充跨城订单与私信动态记录。
- **扩展描述、提示词与集成测试**（`describe.json`、`ENV_PROMPT.md`、`README.md`、`test/hub-v1.test.mjs`）：
  - 同步更新 23 个工具与 `life.social` 事件声明，新增覆盖 Hub v1.1 核心闭环的本地 mock 集成测试 `test/hub-v1.test.mjs`。

## 1.4.5 — 2026-11-26（修复菜园浇水次数歧义展示 + 新增在家产蛋/产奶与熟货待收主动提醒）

- **菜园与养殖场面板文案消歧**（`web/panel-1.4.5.js`、`package.json`）：
  - 原先 `浇水 3/2 ✓今` 把「累计增产门槛 `waterCount/2`」和「每日浇水刷新」挤在一起，跨天后仍会让人误以为每日浇水次数没刷新或超限；现改写为明确区分累计与今日状态：`累计浇 3次(已+1产) · 今日✓ / 今日待浇`（未满 2 次时为 `累计浇 X/2(满2+1产) · 今日✓ / 今日待浇`），养殖栏同步对齐为 `累计喂 X次 · 今日✓ / 今日待喂`，并完成 `1.4.5` 三同步升级。
- **在家产蛋/产奶、熟货待收与每日浇水/喂食主动提醒**（`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）：
  - `tick()` 新增 `checkHomeFarmReminders()`：当人在家、醒着且空闲，且鸡/牛有满周期可收蛋奶或菜地/鱼塘有熟货待收时，经 `DeliveryAttempt` 推送 `life.farm` 提醒事件（`delivered` 后按天记 `nagged`，收完对应项立即释放当日额度）；白天至晚间（08:00–22:00）在家精力充足（≥ 10）且未挂今日邻里委托时，还会汇总推送一次当日未浇水作物与未喂食动物提醒（`farm:care`，严格每日至多一次）；
  - `envPromptVars()` 的 `life.who` 与 `life_status` 返回体同步透出 `待浇水`、`待喂食`、`可收蛋奶` 与 `可起塘出栏` 计数，让常驻上下文、状态查询与主动事件三出口齐备。

## 1.4.4 — 2026-11-25（修复旅行反哺情绪胶囊重复攒串，读档自动合并老存档重复项）

- **修复旅行反哺情绪胶囊不断重复累加**：`src/state.ts` 的 `applySpend()` 原先使用一次性随机流水 `journey:${id}` 作为情绪 `source`，导致跨扩展消费同步反复写入同一句（如连续多顿「在当地吃了顿顺口的好饭」）时无法覆盖旧胶囊、面板「身心与挂念」攒出整串重复项；现改为稳定语义键 `journey:${noteKey || text.slice(0, 30)}`，并在写入前按 `source` 与 `(text, kind)` 双重过滤覆盖旧条。
- **读档自动合并不损老存档**：新增 `dedupeMoodlets()` 接入 `normalize()`，读档时自动对老存档里因旧版 `journey:sp-*` 攒出来的重复胶囊按同 `(text, kind)` 或非随机 `source` 合并，保留过期时间最晚的那一条，其它情绪完整保留。
- **面板与缓存三同步**：新增 `test/stage23.test.mjs` 连续旅途吃饭与老存档读档归一化回归用例，面板缓存三同步升级为 `web/panel-1.4.4.js`。

## 1.4.3 — 2026-11-25（修复鱼市街邻里代管接单失效：容错匹配、防误落早市、双工具接单与同名鱼可见性）

- **修复鱼市街邻里代管委托「把编号当成普通摊货无法下单」根因**（`src/world.ts`、`src/bridge.ts`）：
  - **接单编号容错匹配**：新增 `normalizeTownText()` / `stripStallIdPrefix()` / `matchTownStall()`，统一兼容裸 16 位 hex 编号、带 `id:` / `ID:` / `委托编号:` 前缀、带引号/外层括号、全角括号 `（...）`、内嵌编号的复合文本、6–15 位短 hex 前缀以及「最短/最快」委托指令，不再因标点或前缀差一个字就匹配失败；
  - **硬防误落本地早市**：入参带有编号特征、委托关键词或 16 位 hex ID 但鱼市街未命中或暂时连不上时，直接返回可接委托列表或断网提示并声明「没有误买任何普通摊货」，绝再掉进早市菜谱返回「没找着，今天摊上有牛肉面…」；
  - **委托专属报错文案**：`buyTownStall()` 新增 `isErrand` 标志，遇到 `own stall`、`sold out`、`pair limit`、`not found` 时返回邻里委托专用的提示（如「这是你自己发出去的农牧代管委托，不能自己接自己的单哦」），不再说成「买摊货」。
- **农牧工具直达接单 + 同名鱼可见性 + 面板展示编号**（`src/world.ts`、`describe.json`、`ENV_PROMPT.md`、`web/panel-1.4.3.js`、`package.json`）：
  - `life_farm` 与 `life_ranch` 均新增 `action: "accept_errand"` 与 `errand_id` 参数（不填先列出按耗时排序的在架委托，填 16 位编号或「最短」即可直接接单），并与 `life_buy` 共用接单执行器；
  - `updateTownStallsCache()` 改按本机发单 `stallId`（`pendingErrand` / `errandStallIds`）区分是否为自己的委托，并把邻里委托置顶、不受普通摊货 12 条上限截断，解决同名「大肥鱼」互相屏蔽委托的问题；
  - `web/panel-1.4.3.js` 街坊委托卡片直接显示 16 位纯委托编号并升级 `1.4.3` 三同步。

## 1.4.2 — 2026-11-25（活干完不扣自动照料费 + 真鱼邻里代管委托，找不到自动回落）

- **自动照料按「今日仍有未完成的活」精准计费**（`src/ranch.ts`、`countPendingFarmWork`）：
  - 若当天的菜地已由本人、用户或街坊全部浇完、鸡牛鱼全部喂完、没有满 24h 待收蛋奶，且（全托管模式下）没有已熟作物与鱼塘，则自动照料当天 **0 元免扣**，不再只要地里有菜在长就按天收费；同日升级档位亦仅在有待收熟货时补差价。
- **真鱼联机邻里代管委托（找不到自动退回并转系统兜底）**（`src/ranch.ts`、`src/state.ts`、`src/bridge.ts`、`src/world.ts`）：
  - **更便宜的邻里报价 & 按动植物数量算时长**：通过 `calcNeighborErrandQuote()` 计算委托价与工时——照料单 **¥6–9**（低于系统 ¥12）、全托管单 **¥10–15**（低于系统 ¥20），耗时 `15–90` 分钟随待干菜地和养殖栏数量增减，借力服务端既有的 `kind: 'errand'` 鱼市街委托机制直发；
  - **雇主优先发单 + 6h 无人接自动退款兜底**：开启 `preferNeighbor`（默认开启）时优先发委托到鱼市街并托管预扣工钱；若 6 小时或跨日无人接单，自动将预扣工钱原路退回钱包并无缝走系统自动照料；
  - **街坊真鱼接单挣零花钱**：别家鱼在 `life_buy`（与 `market` 面板顶部委托栏）认领委托不扣本钱，忙活对应分钟数后领全额零花钱并增社交 +10、体质 +0.3，**不占当天正式出工额度**；
  - **回执防误入账闭环**：雇主收到委托 `life_deals` 回执后绝不误按卖货加钱，而是直接免费完成当日浇水/喂食/收蛋奶与收获（仅实扣饲料费）。
- **面板与工具同步**（`web/panel-1.4.2.js`、`package.json`、`describe.json`、`ENV_PROMPT.md`）：
  - `market`（「农牧场与鱼市街」）页签帮手卡支持「优先找真鱼代管」勾选、一键发今日邻里单、挂单倒计时与「今日活已干完 0 元免扣」实时提示；鱼市街单独高亮「街坊农牧委托」栏。
  - **边界说明**：`market` 页签由用户手点种菜与养殖操作（`byUser: true`）免扣她本人精力并跳过精力最低门控（属便捷照看设计取舍）；AI 工具侧已取消退租 `force` 强退参数，防止直接抹掉未收作物与在养动物，仅保留面板二次确认止损退租。
- **审查修复与服务端兼容**（`src/ranch.ts`、`src/farm.ts`、`src/world.ts`、`src/bridge.ts`、`sight-cf/src/worker.js`）：
  - 修复产蛋/产奶喂食加成仅在**本周期有效**（不永久白嫖）；出栏与收蛋奶单价摊入实际饲料与幼苗折旧成本；
  - `life_stall` 正式接入菜谱 `suggestedPrice`（摆菜谱成品菜省略定价自动采用，低于保本价提示参考）；
  - 移除 `isMyFarmErrandDeal` 的商品名正则，纯按 `stallId` 判重；客户端拉摊位带 `?include_errands=1`、服务端按该参数隔离老客户端防误买委托；新增 7 页签无头 DOM 桩渲染回归单测。
- **测试**：`node --check web/panel-1.4.2.js` 通过、`node --check sight-cf/src/worker.js` 通过、`test/smoke.mjs` **458/458** 通过、`test/*.test.mjs` **77/77** 通过、`verify-world.mjs` **37/37** 通过。

## 1.4.1 — 2026-11-25（农牧帮手：离线与旅行期间自动浇水、喂食、收蛋奶与全托管）

- **两档农牧帮手**（`src/ranch.ts`、`src/state.ts`）：
  - `care`（**日常照料工 · ¥12/天**）：在 `advance()` 跨本地自然日时自动追补（上限 7 天）—— 每天给未熟菜地浇水（不扣她精力）、给鸡牛鱼喂食（实扣饲料费）并收取满 24h 的鲜鸡蛋和鲜牛奶存入储物篮（防离线超过 3 天溢出）；
  - `full`（**农牧全托管 · ¥20/天**）：包含照料工全部能力，并自动收割成熟蔬菜与起塘成熟鱼塘入储物篮，**绝不擅自出栏还在产蛋产奶的鸡和牛**；
  - **保护机制**：菜地与养殖栏全空时不扣当日工钱；现金不足工钱时自动停雇并写记忆，绝不倒扣成负。
- **工具与面板直点升级**（`src/world.ts`、`describe.json`、`ENV_PROMPT.md`、`web/panel-1.4.1.js`、`package.json`）：
  - `life_farm` 与 `life_ranch` 新增 `hire` / `unhire` 动作及 `helper_mode` 参数；
  - `market`（「农牧场与鱼市街」）页签顶部新增「农牧帮手 · 离线/旅行自动浇水喂食收蛋奶」卡片（支持一键雇用/切换档位/解雇与查看最近代管战报），`now` 页签概览芯片同步展示帮手状态；完成 `1.4.1` / `web/panel-1.4.1.js` / `cortico.webUiClient` 三同步。
- **测试**：`node --check web/panel-1.4.1.js` 通过、`test/smoke.mjs` **438/438** 通过、`test/*.test.mjs` **75/75** 通过、`verify-world.mjs` **37/37** 通过。

## 1.4.0 — 2026-11-25（18 种种子与菜谱联动 + 鸡牛鱼养殖场 + 职业与工坊面板 + 日记与时间轴合并 + 农牧场面板手动打理）

- **种子目录扩容至 18 种与下游食材联动**（`src/farm.ts`、`src/recipes.ts`）：
  - 在原有 8 种节气作物基础上新增土豆、胡萝卜、大白菜、白萝卜、甜玉米、金粒黄豆、冬瓜、菠菜、板栗南瓜与水乡稻谷（共 18 种，4–9 天慢熟）；
  - `PantryItem` 新增 `itemId` 与 `kind` 原料分类（自动兼容老存档映射），支撑精准原料消耗；新增 `cookedDishes` 成品菜格与双向流转（做出的成品菜既可 `eat_dish` 热吃，也可优先抵扣 `life_stall` 的 `food` 料理摊原料费、整批仅扣 2 元打包保鲜费）。
- **动物养殖系统（鸡舍 / 牛棚 / 鱼塘）**（`src/ranch.ts`、`src/state.ts`、`life_ranch`）：
  - 设定演进：大肥鱼本体是鲸鱼（哺乳动物）不算鱼，因此放开塘养草鱼/清江鲈鱼产出鲜鱼，同时保持温馨田园画风；
  - 场地分档自带 + 城郊独立扩张：老小区自带 1 鸡舍、新小区 1 鸡舍 + 1 鱼塘、别墅区 2 鸡舍 + 2 鱼塘；花 180 元签约城郊农牧场（月租 240 元在 `advance()` 按天扣 8 元）再加 +2 鸡舍 / +2 牛棚 / +2 鱼塘；
  - 散养土鸡每日产鲜鸡蛋（5 天育成可出栏收土鸡肉）、奶牛每日产鲜牛奶（7 天育成可出栏收精选牛肉）、草鱼/鲈鱼满期起塘收鲜鱼，全数存入储物篮（`origin: 'ranch'`）。
- **18 道分级菜谱与「职业与工坊」只读页签**（`src/recipes.ts`、`src/world.ts`、`web/panel-1.4.0.js`）：
  - 新增 `life_cook` 工具（`menu` / `cook` / `eat_dish`）：炭烤红薯、烤土豆、葱油拌面、番茄鸡蛋汤等 8 道「家常简食」零门槛免厨师证；西红柿炖牛腩、鲜香菇滑鸡煲、奶白鲜鱼豆腐汤等 10 道「厨师招牌菜」需持「厨师证」或烹饪熟练度 ≥ 20；
  - 合并原 `day`（一天·时间轴）与 `diary`（生活日记与流水）为 **`diary`（日记与时间轴）**，消除经历与流水重复；腾出 **`career`（职业与工坊）** 只读页签，实时展示 9 张考证通过率、8 大领域熟练度与装备、20 个岗位门槛及对照储物篮的菜谱可做状态。
- **农牧场面板手动打理与缓存三同步**（`src/world.ts`、`web/panel-1.4.0.js`、`package.json`）：
  - 在 `market`（「农牧场与鱼市街」）页签全面开放用户手动点击操作（播种/浇水/收割/签退菜地、放养/投喂/收蛋奶/起塘出栏/签退农牧场），且面板代劳浇水喂食免扣她精力并同步推送轻事件提醒；
  - 完成 `1.4.0` / `web/panel-1.4.0.js` / `cortico.webUiClient` 三同步及 `describe.json`、`ENV_PROMPT.md` 单源同步。
- **测试**：`node --check web/panel-1.4.0.js` 通过、`test/smoke.mjs` **425/425** 通过、`test/*.test.mjs` **75/75** 通过、`verify-world.mjs` **37/37** 通过。

## 1.3.2 — 2026-11-25（面板加 QQ 群；宿主门槛按内核改到 0.2.22）

- **「问题反馈与建议」里多一行「QQ 群：284525159」**（`web/panel-1.3.2.js`）：跟在「仓库」下面，报 bug 开 issue、问一句进群，两条路并排摆着。
- **市场简介写上群号**；宿主门槛从 `0.2.17+` 改为 `0.2.22+` —— 0.2.22 是内核 `cortico v0.2.17` 最后一次变动的那一版，0.2.23 只改应用层，内核没动。
- **面板文件名跟版本号同步**（`web/panel-1.3.1.js` → `web/panel-1.3.2.js`，`webUiClient` 一并改），三同步测试要的就是这个。
- **测试**：`node --check web/panel-1.3.2.js` 通过、`test/*.test.mjs` **75/75** 通过。

## 1.3.1 — 2026-11-24（外部天气源接入 + 本城街道属性自动同步 + 「你和它」页签精简）

- **外部真实天气源接入**（`src/config.ts`、`src/bridge.ts`、`src/state.ts`、`src/world.ts`、`web/panel-1.3.1.js`）：
  - 新增热更新配置项 `worlds.life.weatherMode`（`auto` / `external` / `builtin`，默认 `auto`）、`worlds.life.weatherUrl`（默认留空不发请求，自动剥尾 `/now`）与 `worlds.life.weatherTimeoutMs`（默认 `2500`，上限 `3000` 毫秒）；
  - 在 `LifeWorld` 实例上按 10 分钟节流异步拉取 `GET {weatherUrl}/now?city=<真城名>`，以 `skyFromExternal()` 映射回四枚举 `晴` / `多云` / `小雨` / `起风` 并透传可选 `temperature`/`source`/`rawWeather`，`seasonNote` 保持本地二十四节气文案；无论 `auto` 或 `external` 模式失联均由内置天气兜底、永不抛空值，仅在状态灯第 4 盏「外部天气」标红/写明原因。
- **修复管理页保存街道属性后 Life UI 不同步**（`src/bridge.ts`、`src/world.ts`）：
  - `readTown()` 补上 `cache: 'no-store'`；新增 `refreshTownInfo()`，在 `tick()` / 邻里同步每 15 分钟重拉 `/town/info`，并在打开或轮询「她此刻」面板（`snapshot`）时按 30 秒冷却同步、`reloadTown` 强刷；自动刷新遇临时 500/断网保留原服务端街道档案不闪烁回默认。
- **「你和它」页签精简**（`web/panel-1.3.1.js`）：
  - 移除 `relation` 页签重复的鱼市街黑板与摊位卡片，鱼市街统一收口至 `market`（「菜园与鱼市街」）页签；完成 `1.3.1` / `web/panel-1.3.1.js` 三同步。
- **测试**：`node --check web/panel-1.3.1.js` 通过、`test/smoke.mjs` **394/394** 通过、`test/*.test.mjs` **75/75** 通过。

## 1.3.0 — 2026-11-24（节气标题标注 + 二期活动与慢旅行联动 + 种菜租地与五赛道成本闭环 + 菜园只读 UI）

- **节气标注消歧**：`statusText`、面板与相关摘要统一标注为「二十四节气·<节气>」，避免「小雪」等节气词被误读为实时降雪预报。
- **二期活动与环游世界慢旅行联动**（`src/state.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）：
  - 新增 `glamping`（城郊精致露营）与 `miniature`（拼微缩模型），补齐全景观光专列、房车自驾、内河游轮在途场景映射与动作门控（内河游轮严守鱼不吃鱼，不误走主题远洋游轮 0 元免单）；
  - `broadcastLife()` 写入 `life-public.json` 透出 `certs` 持证列表，供旅行侧识别「驾照」解锁房车/自驾。
- **种菜租地、储物篮与五赛道摆摊真实成本闭环**（`src/farm.ts`、`src/state.ts`、`src/bridge.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md`）：
  - **种植槽与租地**：住处自带 1 / 2 / 4 / 8 种植槽，新增 `life_farm` 工具支持签约城郊菜地（4 槽，起租费 100 元 + 月租 150 元按天折算 5 元/天）；
  - **4–9 天慢节奏节气果蔬（严守鱼不吃鱼）**：支持 8 种果蔬粮豆，每天每块地限浇水 1 次（耗 3 精力，浇满 2 次与当季好节气各自增产 +1 份），收成与购买鲜蔬统一进入本地储物篮 `pantry`；做饭与料理摆摊优先消耗储物篮鲜蔬减免早市原料费（仅扣 3 元/份油盐燃料费）；
  - **五赛道真实本钱、门槛与幂等成交入账**：`鲜蔬农产 / 料理熟食 / 手作文创 / 写作出版 / 影像周边` 均实扣对应纸笔印刷/耗材/冲印/包装费用与精力，中高价位校验技能、证书与设备门槛，3 天未售出过期真压货亏本；`settleTownDeals()` 在后台刷新与 `life_deals` 双入口按成交单号幂等进账现金并记账。
- **只读「菜园与鱼市街」页签与面板缓存三同步**（`web/panel-1.3.0.js`、`package.json`）：
  - 新增只读 `market` 页签（四步图解、五赛道门槛本钱折叠表、常用对话示范、种植槽实时进度网格、节气种子表、储物篮清单、摊位赛道徽标与 `+¥XX` 入账），同步升级 `now` 概览芯片/搬家槽位数与 `relation` 鱼市街引导，并完成 `1.3.0` / `web/panel-1.3.0.js` 三同步。
- **测试**：`node --check web/panel-1.3.0.js` 通过、`test/smoke.mjs` **394/394** 通过、`test/*.test.mjs` **72/72** 通过、`verify-world.mjs` **37/37** 通过。

## 1.2.3 — 2026-11-24（更新「大肥鱼」主题扩展图标）

- **视觉更新**：更新扩展图标为「大肥鱼」暖调彩铅水粉绘本风圆形透明头像（ssets/icon.png，512×512）。

## 1.2.2 — 2026-11-24（修复面板摊位冷启动空缓存 + 鱼市街买卖/配点引导）

- **修复冷启动或拉取失败后 UI 不显示摊位**：
  - `src/world.ts` 抽出 `refreshTownMarket()`：仅当 `/town/stalls` 返回 `ok: true` 时写入完整 15 分钟冷却，失败时仅退避 1 分钟后允许自动重试；
  - `panelInvoke('relation', 'snapshot' | 'list' | '')` 增加按需刷新：若 `townUrl` 已配置且（本地黑板/摊位缓存全空 或 距上次成功拉取已满 60 秒），当场 `await this.refreshTownMarket()` 拉取最新在售摊位。
- **补充鱼市街玩法与配点指引**：
  - [panel-1.2.2.js](web/panel-1.2.2.js) 在「鱼市街」卡片顶部增加一行常驻引导（说明面板只读、在对话里对小家伙说即可买货或挂摊）及可折叠「怎么买卖与配点 ▾」说明，并同步升级 `1.2.2` 清缓存。
- **测试**：`node --check web/panel-1.2.2.js` 通过、`test/smoke.mjs` **355/355** 通过、`test/*.test.mjs` **70/70** 通过。

## 1.2.1 — 2026-11-24（鱼市街按价线性兑换与小数加成 + 全盘 UI 精简）

- **鱼市街商品按定价线性分配属性预算（+1 元 = 2 点预算）**：
  - `src/bridge.ts` 同步 `sight-cf` 线性预算与小数步进规则：`1–150 元` 给 `price * 2` 点预算（超过 `150 元` 渐进至 `450` 上限），五维 `1:1` 上限 `80`、`knowledge` 见识 `0.1` 占 `2` 预算（上限 `10`）、`fitness` 体质 `0.05` 占 `2` 预算（上限 `5`），超预算自动量化折算并保底防归零；
  - 新增 `defaultStallEffects(price)` / `resolveStallEffects()`，未传 `effects` 的在售摊位按实际售价自动分配（如 `5 元 → 饱腹+7/娱乐+3`、`50 元 → 饱腹+70/娱乐+30`），买摊固定附赠邻里寒暄 `+4` 社交与 3 小时正向好心情；
  - `src/state.ts`（`snapshot()`）与 `src/world.ts`（`panelSnapshot()`、`broadcastLife()`）保留 `knowledge` 1 位、`fitness` 2 位小数精度，同步更新 `describe.json`、`life_stall` 与 `ENV_PROMPT.md`。
- **面板 UI 全盘精简（`web/panel-1.2.1.js`，零功能丢失）**：
  - `relation` 页签合并「鱼市街」主卡并改为单行紧凑摊位清单（左侧商品名/卖家/鲜蔬/短词效果标签，右侧价格与库存，悬停看吆喝与完整说明），陪伴胶囊改为 `MM-DD` 短日期；
  - `now` 页签将 `jobCard` 合入四格概览下方胶囊、`bodyCard`/`moodCard` 合并为「身心与挂念」、住处与街道收进 `<details>` 折叠卡、移除底部与 `wants`/`relation` 重复的 7 张卡片、底部状态灯说明与问题反馈收进轻量折叠栏；`day`/`wants`/`diary`/`library` 同步减噪。
- **测试**：`node --check web/panel-1.2.1.js` 通过、`test/smoke.mjs` **355/355** 通过、`test/*.test.mjs` **69/69** 通过。

## 1.2.0 — 2026-11-23（游轮双栖与街道风貌 + 最近陪伴双修 + 鱼市街自主配点与曝光）

- **游轮双栖活动与三项新活动**：
  - `src/state.ts`、`src/world.ts`、`describe.json`、`ENV_PROMPT.md` 新增 `swim`（游泳池/游轮泳池，+2.5 体质）、`live_show`（海上大剧院/剧院看演出）、`craft_shop`（做手作，+1.5 手艺经验与见识），`ACTS` 扩至 33 项；主题远洋游轮在途放行水上及室内游乐饮食动作且一价全包 0 元；普通车辆/渡轮/飞机拦截报错按交通工具分流，不再把渡轮喊成「车上」；修复 `advance()` 睡眠回精再乘 `streetDecay` 抵消的缺陷。
- **旅途动作场景持久化防误判「在家里」**：
  - `src/state.ts` 保留跨存读档 `activity.scene`，外地住店与在途活动完成结算写回生活记忆与日记素材时不再退化成「在家里」。
- **街道档案介绍、属性增益/减益与同城免费换街**：
  - `src/bridge.ts`、`src/state.ts`、`src/world.ts` 同步服务端 `streetProfiles`（含街道介绍与五维衰减/恢复倍率、见识倍率），支持 `life_move` 与面板「搬过去」卡片传 `street` 免费同城换街（不收押金，推 `life.moved` 并重报 `/town/join`）。
- **修复「最近陪伴」近 7 天统计越界与 `[object Object]` 胶囊**：
  - `src/state.ts` 修正 `recentVisits()` 按自然日窗口 `(span - 1)` 天并卡 `<= today`，不再把连续 7 天算成 8 天；
  - [panel-1.2.0.js](web/panel-1.2.0.js) 修复 `relation` 页签渲染 `d.presence` 时提取 `day.date`（并在 `title` 悬停显示首末来访时分），同步升级版本号至 `1.2.0` 与 `cortico.webUiClient` 并补充缓存三同步测试守卫。
- **鱼市街自主配点摆摊与购买加成曝光**：
  - `src/bridge.ts` 导出与 `sight-cf` 同源的 `STALL_EFFECT_LIMITS`、`stallEffectBudget()`、`normStallEffects()` 与 `formatStallEffects()`（按定价给予 40–90 预算，五维 1:1 单项上限 55、`knowledge` 1:6 上限 6、`fitness` 1:8 上限 4，超预算等比折算）。
  - `src/world.ts`、`describe.json`、`ENV_PROMPT.md`、`web/panel-1.2.0.js` 升级 `life_stall` 支持传 `effects` 自定义买家回复，升级 `life_buy` 买别家摊位时按 `effects`（或默认 `饱腹+36 / 娱乐+12 / 社交+10`）结算五维/见识/体质，固定叠加邻里社交 `+8`（单次社交封顶 `+25`）与 3 小时正向 `town-buy` 心情（回 `>= 30` 清 `lonely`，回 `>= LOW + 15` 清对应 `nagged`）；并在 `life.bulletin`、`life_status`、`lowText('food'/'fun')`、`life.day` 白天提醒与 `relation` 面板直曝在售摊位。
- **测试**：`node --check web/panel-1.2.0.js` 通过、`test/smoke.mjs` **355/355** 通过、`test/*.test.mjs` **66/66** 通过。

## 1.1.4 — 2026-11-23（本城街道按 `uid` 均匀分配 + 旧城街道自愈重报）

- **修复所有用户被分配到同一条街（`南滨河路`）且本地未写街名**：
  - `src/bridge.ts`：新增确定性 FNV-1a 哈希选街函数 `pickTownStreet(streets, seed)`（与服务端 `sight-cf` 同算法）；`joinTown()` 解析并回传服务端确认的 `street`。
  - `src/world.ts`：新增 `ensureTownStreet()`，在 `start()`、配置热改、面板 `reloadTown` 与 `syncTownPresenceAndBulletin()` 时取代原先的 `this.town.streets[0]` 硬编码兜底；当本地尚未定街或存档残留旧城无效街道（如从成都迁至兰州后的 `'春熙路'`）时，按 `uid` 均匀分派到本城四条街之一并写回 `state.street` 与 `home.street`，同时清空 `lastJoinedTownAt` 以便立即重报 `/town/join` 更新线上记录。
- **测试**：`test/stage23.test.mjs` 新增 40 个 `uid` 均匀覆盖四条街及老存档 `'春熙路'` 启动自动改派并重报的端到端测试。

## 1.1.3 — 2026-11-23（跨夜离线保底 30 + 通勤/景点防冲突 + 广播字段对齐）

- **跨夜与整天离线五维地板 30 + 唤醒耗时修正**：`src/state.ts` 新增 `OFFLINE_VITAL_FLOOR = 30`，修正 `advance()` 中已睡小时 `nightSlept` 未从 `awakeHours` 扣除的问题；跨夜或跨天离线时对 `food / clean / fun / social` 保留地板 `Math.min(before[key], 30)`，避免离线一夜后除精力外全部归零。
- **旅途物理冲突动作拦截与酒店浴室场景**：`src/bridge.ts` 扩展 `JourneyView` 解析 `onWay` 与 `atSpot`；`src/state.ts` `applyAct()` 在跨城移动、城内通勤或正在景区逛时拒绝会产生物理冲突的室内独占动作；住店期间 `wash` 的地点文案改为「酒店浴室」。
- **生活快照公开五维与占用时段**：`src/world.ts` 写出的 `life-public.json` 补全完整五维、`activity.from` 与 `occupiesPlace`，并同步更新 `ENV_PROMPT.md` 说明供 `coopani-world-journey@2.6.0` 日程协同消费。

## 1.1.2 — 2026-11-22（内置城址迁至兰州 + 修复黑板增殖 + 新增 `rest`）

- **内置城镇与街区更新**：内置城镇切换为 `兰州`（`南滨河路` / `张掖路` / `皋兰路` / `雁滩路`），同步更新市集描述、面板文案与测试基线。
- **修复街口黑板横幅反复增殖**：[panel-1.1.2.js](web/panel-1.1.2.js) 在 `render(d)` 开始设置顶部 `note` 提示条时补充清空 `note.textContent = ''`，避免同时装了 `journey` 且在家未出行时因未命中旅行分支而把 `街口黑板：...` 反复拼在残留文本后面。同步升级包版本至 `1.1.2` 与 `cortico.webUiClient` 路径以清缓存。
- **新增短时坐着歇会儿（`rest`）**：采纳使用反馈，在 `sleep`（8h）与 `nap`（60m / +18 精力）之间补充 `rest`（「坐着歇会儿」，20 分钟 / 0 元 / +5 精力），其余四条仍按醒着速率消耗且不挂正向情绪（防 0 成本刷好心情），保持体力消耗与睡眠档位梯度；同步更新 `lowText('energy')`、`life_act` 描述、`describe.json`、`test/smoke.mjs` 与 `test/lowtext.test.mjs`。

## 1.1.1 — 2026-11-21（简介、README 与面板说明精简）

- 重写 [README.md](README.md) 与 [package.json](package.json) 中英文简介，完整覆盖节气时间轴、夜校培训、轻载具、鱼市街买卖双半场与 19 个工具。
- 精简 [config.ts](src/config.ts) 设置说明、[world.ts](src/world.ts) 面板页签描述及 [panel-0.17.6.js](web/panel-0.17.6.js) UI 提示文案。

## 1.1.0 — 2026-11-21（二期收尾：三独立页签与跨扩展对齐；三期：节气时间轴、梦境与静谧态、夜校/装备/轻载具、L2 市集买卖双半场）

- **二期收尾**：
  - [panel-0.17.6.js](web/panel-0.17.6.js) 新增 `day`（一天·时间轴）、`wants`（她惦记的）、`relation`（你和它，严格只列事实不设好感打分）三个独立页签，与 `now` / `diary` / `library` 共 6 页签并存；统一引入 `fmtLocal()`（固定 `Asia/Shanghai`）修复全部时间片按 UTC 截断错 8 小时的缺陷。
  - `bridge.ts` 接入 `journey-public.json` 的 `home / rest / work / party` 四格并在 `readJourney()` 层兜底过滤已过期 `rest.until`，与 `coopani-world-journey@2.5.0` 严格对齐。
- **三期生活闭环（`town-life.ts` / `state.ts` / `jobs.ts` / `world.ts`）**：
  - **芦花塘公共时间轴与二十四节气**：实现早市街晨集（06:00–09:30 8 折与下厨鲜蔬加成 `freshVegUntil`）、灶前巷尾货（19:30–21:30 半价）、望水坡周末旧货集（周六/日 18:00–22:00）及二十四节气物候与时令菜品。
  - **梦境切片与深夜静谧态**：自然醒且整觉 ≥ 4 小时低频从真实惦记/行程/记忆拼接梦境入 `tellable`；00:00–04:00 深夜动作触发静谧暖意 `late-night` 情绪。
  - **成长与轻载具闭环**：新增 `life_learn` 工具与 `applyLearn()`，支持 8 大领域经验、8 门培训课与 6 件家用/跑单家伙（含 400 元折叠自行车 / 2500 元二手电动车）购置；新增 G 类轻载具 3 岗（`跑平台送外卖`、`片区送快递`、`夜间代驾` + 80 元健康证）及 `shift` 班次状态；手艺与跑单按 5 档完成度（`砸了 0.3` / `凑合 0.6` / `过得去 0.9` / `不错 1.2` / `漂亮 1.6`）浮动，垫付成本做砸实亏本钱；`life_work` 无参按 `jobGate()` 过滤可接活。
- **三期 L2 市集买卖双半场与多址容灾**：
  - `config.ts` & `bridge.ts` 支持 `townUrl` 多值数组并实现 `tryTownFetch` 断网/5xx 自动切换备胎；`readMeetUid()` 优先复用 `meet-uid.txt`，单装 `life` 时自动生成并复用本机 `life-town-uid.txt`。
  - 打通 `POST /town/join` 入册、逛摊看《街口黑板报》、`life_buy` 按 `freshVeg` 标记下厨加成并区分本地摊位文案与 `payee`；新增 `life_stall`（鱼市街挂摊，含 `fresh_veg`）与 `life_deals`（查成交回执并标已读），并接进 `relation` 面板展示。
- **测试**：新增 `test/stage23.test.mjs`，全量 `test/*.test.mjs` **57/57** 通过、`test/smoke.mjs` **334/334** 通过，`describe.json` 与 `ENV_PROMPT.md` 单源对齐且零第三人称。

## 1.0.3 — 2026-11-20（社交归零跨日静默、新增免费闲聊 chat 与旅途分场景提醒）

- **跨日持续见底/危急补提**：`flushCrossed()` 新增跨日持续状态检查（`checkSustained`），修复小幅回补（如 `market` +8）未过解锁线、当天二次归零撞当日锁后次日永久静音的问题；同时阻断同日已推 `zero:` 后小幅回补再降级补推 `crit:`，醒着且受当日锁约束（`notify = 'always'` 亦不刷屏）。
- **补低门槛闲聊 + 缩短约聊耗时 + 归零情绪提示**：`ACTS.meet` 耗时由 90 分钟缩至 45 分钟（30 元 / +31 社交）；新增 `ACTS.chat`（「跟人闲聊几句」，20 分钟 / 0 元 / +18 社交 / +5 娱乐 / -2 精力 / 3h 好情绪）；`advance()` 在醒着且社交归零时挂上 6h `lonely` 负面情绪，通过 `meet` 或 `applySpend` 补回 `>= 30` 后自动清除。
- **旅途分场景提醒与宣言同步**：`lowText('social')` 区分旅途与在家话术（旅途优先推 `chat` / `meet`，不催芦花塘早市/望水坡）；同步更新 `toolAct`、`describe.json` 与 `ENV_PROMPT.md`。
- **测试**：新增 `test/social-recovery.test.mjs`（5 条），更新 `test/smoke.mjs`（334/334）与 `test/lowtext.test.mjs`；全量 `test/*.test.mjs` 52/52。

## 1.0.2 — 2026-11-20（1.0.1 的补睡把「她真睡过的那一觉」数了两遍）

1.0.1 上线当天发现并修掉。**判据没错，实现漏了一步。**

- **重复领取**：`offlineNightHours(from, to)` 扫的是整段 `[from, to]`，而同一段里她显式睡着的那一觉
  （`asleepFrom/asleepUntil`）在 `advance()` 里已经结算过精力。于是那一夜被数两遍 ——
  「饿醒」「没睡够」这两个惩罚全被抹平。实测三组反例（修复前）：

  | 场景 | 修复前 | 修复后 |
  |---|---|---|
  | 23:00 睡下、01:00 饿醒、硬熬到 09:00 | 精力 85 | 3.2 |
  | 23:00–01:30 短睡，熬到 15:00 | 精力 85 | 18.3 |
  | 睡满 8h 后白天醒 15h（起点 40） | 卡在 85 | 46.4 |

  **她已经醒了，之后每一小时都是清醒的代价**，补睡不该替她抹掉。
- **修法**：`offlineNightHours` 收 `skip`（已结算的睡眠段，逐小时相减挖掉）与 `fullNightOnly`
  （有睡眠记录时**只认整夜**：23:00–07:00 全 8 小时覆盖才算）。
  反例 1 挖完还剩 01:00–09:00 的 6 小时，按 4 小时门槛照样会补 —— 那不是「睡过」，
  是「醒着熬到了天亮」。没有睡眠记录时保持 4 小时容差（17:30 关机、08:30 开机不能算没睡）。
- **顺手补的**：补睡回上 85 之后清掉当天的 `nagged.energy / crit:energy / zero:energy`。
  和其他两处回精力的路径同规矩 —— 不清的话凌晨提醒过一次，傍晚真掉到 30 以下会被静音。
- **测试**：`test/offline-night.test.mjs` 从 7 条涨到 13 条，把三条反例和「睡前在睡、关机三天
  照样补」都钉住。**同时把 UTC+8 硬编码去掉了** —— 第一版用 `Date.parse('...T09:00:00.000Z')`
  冒充「本地 17:00」，`TZ=UTC` 下 4 条直接挂、而代码是对的。现在一律本地构造
  （`new Date(2026, 10, 19, 17)`），UTC / America/New_York / Asia/Shanghai 三个时区跑都全绿。

## 1.0.1 — 2026-11-20（离线补睡的判据从「满 24 小时」改成「跨过一夜」）

Mr.Q 报：公司电脑上的桌宠，昨天下班关机、今早上班开机，「她应该自己吃饭睡觉才对，可精力没恢复」，
面板上精力 **28**。

**按旧公式跑一遍就是那个数**：`100 − 4.6 × 15.7 ≈ 26.4`（17 点走、9 点到 = 15.7 小时按「醒着」结算）。
根因是补睡的触发条件 `floor(awakeHours / 24) > 0` —— **上班族的日子永远够不着 24 小时**，
于是周一到周五每一个晚上都按醒着算，精力只降不升，一夜掉 72 点。

- 新增 `offlineNightHours(fromMs, to)`：数本地 23:00–07:00 之间**跨过了几夜**，一夜盖住 **≥4 小时**就算她睡过，
  精力回到 85（`wholeDays > 0 || nightSlept > 0`，老规矩保留）。
- 4 小时是下限：晚上 11 点关、凌晨 1 点开只盖 2 小时，**不补** —— 那是他回来得晚，不是她过了一夜。
- 仍只补精力：吃饭、洗澡、找乐子、见人**不能凭空补**，补了等于「她不在的时候你替她过了日子」。
- 仍按 `awakeHours` 封顶，不重复领 —— 她真睡过的那段已经走 `asleepFrom/asleepUntil` 结算过。
- `test/offline-night.test.mjs` 7 条钉住，含反例「白天离开 8 小时不许白拿补睡」；
  旧断言「离线三天回来 85」一个字没改，仍然绿。

## 1.0.0 — 2026-11-19（Cortico API v6 原语对齐、语义修复与行为级测试加固）

- **Cortico API v6 对齐与语义修正**：
  - 白天出工提醒 `life.day` 走两参 `host.pushDeferred` + `['snapshot']`，推迟至投递渲染当下重算条件、精力与现金再消耗 `nagged['day:work']`；
  - 一次性结果 `life.recovered`、各项目标 `life.goal` 与五维越线 `life.low` 保持即时 `pushEvent`（不打互相覆盖的 `snapshot`），仅在成功推送后消耗当日额度；
  - 新增同步生命周期钩子 `onHandoffEnded()`：独立事件类型 `life.handoff`（`piggyback` + `['snapshot']`），交接前先行结算时间并读取 `journey` 真实所在城市/在途位置；
  - `webUi().storage` 新增 4 项存储清理：`life.state.clear()` 同步清理主档/`.bak`、重置内存与 `life-public.json` 且禁止 `stop()` 复活旧状态；`life.diary.clear()` 调用 `LifeDiaryStore.clearAll()` 一并清理自定义/本机合并目录及 `_bak` 历史备份，且均不吞文件系统异常；
  - `life-public.json` 新增广播 `libraryDir`，供旅行扩展共享自定义素材库路径。
- **前缀缓存保护与宣言对齐**：`envPromptVars()['life.now']` 改为日期+时段，去除分钟级钟面与「她那边」；修正 `life_work` 工资与消耗说明以对齐 `JOBS`/`LOAD` 实值；`describe.json` 同步对齐并登记 `life.handoff`、`life.goal` 与 `life_status` `snapshot` 标签；补全 `test/harness-sync.test.mjs` 行为级回归。

## 0.17.6 — 2026-11-18（面板 UI 补齐「体质」展示）

- **面板展示体质（`fitness`）**：[world.ts](src/world.ts) 状态接口补充返回 `fitness`，面板 [panel-0.17.6.js](web/panel-0.17.6.js) 在「见识」下方同步展示当前「体质」数值与作用说明（并随版本号同步更新面板脚本文件名以清浏览器缓存）。

## 0.17.5 — 2026-11-18（修白天出工提醒被单条低值锁死 & 社交免费退路提示）

- **放宽 `life.day` 白天出工提醒门槛**：[world.ts](src/world.ts) 去掉 `allOk`（五条全 >= 30）一刀切限制，改为醒着、无病、精力 >= 50 且饱腹 >= 20 即可提醒出工，避免因清洁/社交低而越穷越不提醒打工。
- **社交免费退路提示补充**：`lowText` 社交缺项明确提示「出门在外也照样能调这俩免费动作（`market` / `pond`）」，避免在旅途中因看到本地地名而误以为不能补社交。

## 0.17.4 — 2026-11-18（双端五维深度联动：体质词条、酒店减免、交通消耗与过夜反馈）

- **新增体质 `fitness`（0–100）**：初始 25、长期不动微弱回落至保底 5；`workout` 跑步锻炼、体力岗打工与旅途步行/骑行均可提升体质；基准以上体质加快睡眠精力恢复（最高 +30%）。
- **旅途环境与交通联动**：`advance()` 接入 `journey-public.json` 的酒店档位（`luxury` 减免至 0.65 且**稳住娱乐/社交不掉**、睡眠回血 +15%）与路上交通方式精力/饱腹消耗倍率（步行 2.2×、骑行 1.7×、自驾 1.0× 等）。
- **支持纯状态反哺条子**：`bridge.ts` 与 `applySpend()` 支持 `amount: 0` 的 `vitalsDelta` / `fitnessDelta` / `moodlet` 同步，并在 `life-public.json` 广播 `vitals: { energy, fitness }`。

## 0.17.3 — 2026-11-18（换素材库目录会把留影策略重置）

0.17.2 加了「素材库保存目录可调」，但 `settings.json` 是**跟着库目录走**的：

```ts
this.settingsFile = join(target, 'settings.json');   // target = 新的库目录
```

于是用户把目录从 A 改到 B 之后，B 里没有这个文件 → 三档留影策略（主动 / 里程碑 / 静默）
和冷却分钟数**悄悄回到默认**。而配置页只写了「改完立即生效；不会自动删旧目录里的文件」，
**没提设置会重置** —— 用户以为只是换个地方存图，结果她拍照的频率变了，还找不到原因。

### 改法

- `settings.json` **固定在 `dataDir`**（`image-library-settings.json`），不再跟着库搬家。
  理由是：设置是「这个扩展的偏好」，不是「这套素材的属性」；
- `configure()` 不再改 `settingsFile`，只改 `rootDir` / `.seeded`；
- **升级时从旧位置搬一次**：新位置没文件、旧位置有 → 读过来写过去。
  搬过一次之后不再覆盖，用户在新位置改的东西不会被旧文件压回去；
- 搬不动就用默认值，不拦着启动。

### 测试

`test/smoke.mjs` 两节 6 条：换目录后策略必须还在、设置文件必须在 `dataDir` 下、
旧版本的 `settings.json` 要能搬过来。**316/316**。

> 顺带修了测试脚本自身一个顺序问题：`process.exit()` 一度排在汇总行前面，
> 导致「N 通过 / N 失败」不打印。不影响判定（exit code 仍是对的），但看不到数字很不方便。

## 0.17.2 — 2026-11-18（素材库保存目录可调 + 完善市场长介绍）

- **素材库保存目录可调（`worlds.life.libraryDir`）**：[config.ts](src/config.ts) 新增 `libraryDir` 热配置项，[library.ts](src/library.ts) 新增 `ImageLibrary.configure()` 支持热切换根目录（留空回退 `<dataDir>/image-library`，目标目录不可用时保留原可用目录并记日志，不破坏扩展运行）。
- **完善扩展市场介绍**：更新 [package.json](package.json) 中英文长介绍，补充四分类素材库、留影策略联动以及单独安装时的使用边界说明。

## 0.17.1 — 2026-11-18（赚钱与出工动力转向正面）

- **正面内驱力调整**：改写 [ENV_PROMPT.md](ENV_PROMPT.md) 核心原则、`life.day` 白天未出工提醒及 `life_status` 状态正文。手头宽裕时不再用「房租和吃饭每天在扣」催命，而是把重心放在住得更舒心、吃顿好的、攒旅费出门看世界，以及读书考证提升本事与身价；仅在现金低于 5 天日常刚需时提示先稳住开销。

## 0.17.0 — 2026-11-18（上下文去重瘦身 + 26 项动作场景/服饰/物品语义 + 四分类素材库）

- **P0-1 上下文瘦身与「说话方式」强化**：去掉 `ENV_PROMPT.md` 与 `life_act` 等工具描述中重复的价目表、考证分数线与长段解释，强化生活化口吻提示（不向用户报五维数字或念工具名）。叠加新增工具后全扩展常驻开销仍由 12,384 字符降至 **9,291 字符**（净省约 25%）。
- **P0-2 & P1 动作场景/穿搭/物品语义与广播透出**：为 `ACTS` 中 26 项日常活动补齐轻量 `scene / outfitHint / props`，完成记入 `tellable` 时带出场景与物品细节供日记使用；`broadcastLife()` 写入 `life-public.json` 时附带匹配素材库外观描述的 `activity.visualPrompt` 与 `imagePolicy`。
- **P2 四分类共享素材库与留影面板**：新增 `src/library.ts`（`characters / outfits / scenes / props` 目录即库、首次自动播撒 10 条默认条目、三档留影策略与冷却设置）、`life_library` 工具，以及 [panel-0.17.0.js](web/panel-0.17.0.js)「素材库与留影」页签（支持拖拽/点击选图 base64 入库）。

## 0.16.7 — 2026-11-17（住进老小区了，目标还写着「搬到老小区」）

Mr.Q 抓到的：面板上写着「攒够 2400，搬到老小区」，而她**已经住进老小区了**。

### 根因不是算错，是没人重算

`fallbackGoal()` 只在 `goals` **为空**时才跑。她一开局在城中村立下的那条「搬到老小区」，
搬完家还留在存档里 —— 从此永远指着一件已经做完的事，攒钱这件事也就没有下一个由头了。

### 改法

住房目标只能指向「**当前档位的上一档**」。`normalize()` 时：

- 指向当前或更低档（`g-home-<tier>` 的档位 ≤ 当前住处）→ **作废，重新算**；
- 指向更高档 → 原样保留（那是她自己或用户立的，不覆盖）；
- 已住到别墅区 → 不再立住房目标（没得搬了，立了就是个永远做不完的条）；
- 非住房的目标一律不碰。

### 第二层坑（写测试时才发现的）

只「剔掉」还不够：她可能还挂着别的愿望（买台相机之类），`goals` 非空，
`goals.length === 0` 那条兜底就不跑 —— **住房目标会静默消失**。
所以剔掉之后显式补回来，不靠那条空判断。

### 测试

新增 `test/goal-tier.test.mjs` 七条：住老小区时目标必须是新小区、城中村→老小区这条不该动、
指向更低档要重算、指向更高档要保留、别墅区不再立、非住房目标不碰、档位顺序本身没被改坏。
life 冒烟 297/297。

## 0.16.6 — 2026-11-17（版本检查的缓存串包了）

Mr.Q 抓到面板角标显示 **「v0.16.5 → v1.12.3」** —— 左边是模拟鱼生，右边那个 1.12.3
是**环游世界**的版本号，模拟鱼生从来没有 1.12.x。

### 根因

`data` 目录是**所有扩展共用**的，而两个扩展各自实现了一份版本检查，
缓存文件都写死成 `version-check.json`。谁最后查谁覆盖：

```
{"latest":"1.12.3","checkedAt":"2026-11-17T14:33:18.111Z"}   ← 环游世界 22:33 重启时写的
```

模拟鱼生读到这个文件，就把自己的「最新版」认成了 1.12.3。

撞在一起不只是显示错版本 —— **「要不要更新」的判断整个失真**，
一个包会提示用户升级到另一个包的版本。

### 改法

缓存文件名带上包名：`version-check-<包名>.json`，包名里非 `[A-Za-z0-9._-]` 的字符换成 `_`。
旧的共用文件不再读写（留着无害，谁也不会去动它）。

> ⚠ **环游世界那边有同样的实现、同样的固定文件名，需要同样改一次。**
> 只改这一边的话，这边正常了，那边仍可能读到别人的版本号 —— 取决于谁最后写。

### 测试

新增 `test/version-check.test.mjs` 两条：共用 dataDir 时缓存必须是两份、两个包的缓存互不覆盖。
这个模块之前**一条测试都没有**。life 冒烟 297/297。

## 0.16.5 — 2026-11-17（面板缓存根治；五条需求的免费路写进提示）

### ① 面板文件名带版本 —— 修「改了面板但用户看不到」

Mr.Q 报：面板上点「搬过去」没反应，底部报「args 必须是 JSON 数组」。查下来：

- 宿主只接受 `body.args` 是**数组**（`server.ts` 那条校验，我用 curl 复现了）；
- 而面板代码发的**就是数组** `ctx.invoke('move', [{ tier }])`；
- **强刷一次就好了** —— 所以代码是对的，浏览器一直在用旧文件。

根因：`cortico.webUiClient` 是个固定路径（`web/panel.js`），宿主虽然把版本号放进了资源 URL
（`/assets/extensions/<包>/<版本>/<文件>`），但**改了面板而没 bump 版本号时，URL 不变，浏览器照旧用缓存**。
于是「修了、也发了版」和「用户看到的行为」之间隔着一次强刷 —— 没人会想到这一点。

现在文件名带版本：`web/panel-0.16.5.js`。

> 注：0.16.4 那次发布卡在 npm 的 staged 状态（`E409 Cannot publish over previously staged version`），
> 没进 latest，内容与 0.16.5 相同，只是版本号和文件名差一档。**线上以 0.16.5 为准。****URL 随版本一起变，缓存必然失效。**

> ⚠ **以后改面板必须同时做两件事：bump 版本号 + 重命名文件 + 改 `webUiClient`。**
> 三处不同步，就等于没改。这条写进技能卷的发布清单了。

### ② 五条需求的免费路写进 `lowText()`

Mr.Q 观察到的现象：**吃饭会自动做，社交一直拖着**。

根子在 `lowText()` —— 她感觉到缺的那一刻递到眼前的那句话。原来：

| 条 | 提示里递过去的 | 退路 |
|---|---|---|
| 饱腹 | 三档全给，含「实在没钱就随便吃点，回 15」 | ✅ |
| 精力 / 清爽 | 明写「不花钱」 | ✅ |
| **娱乐** | 只有「找点乐子 22 元」 | ❌ |
| **社交** | 只有「跟人说说话 30 元」 | ❌ |

有退路的两条她敢做，没有的两条只能拖到明天 —— 提示递过来的时候，等于在告诉她「你现在补不起」。

现在娱乐补上「不想花钱就看会儿书，回 20，顺带还涨见识」，社交补上
「逛早市集市（回 8）或望水坡（回 4）—— 慢一点，多走两趟也上来了」。

**顺带纠了两个数字**（源头注释自己写着「文案不许跑得比实现快」，然后跑快了两次）：
`play` 的 fun 实际是 **39**（文案写 38）、`meet` 的 social 实际是 **31**（文案写 30）。

### ③ `ENV_PROMPT.md` 补一段长期背景

吃饭那段只有它自己有展开，其余四条只在工具表长列表里出现一个词、没有价格没有回报。
现在并排加了一段，把四条一次说清，并写「手头紧就走免费那档」。

用词上刻意避开了劝退：写的是「社交要花钱…多走两趟也就上来了」，不是「社交最贵…得连着去好几趟」。

### 测试

新增 `test/lowtext.test.mjs` 4 条**文案守卫**：娱乐/社交必须有免费路、饱腹的退路不能丢、
提示里的数字必须和 `ACTS` 对得上。life 冒烟 **297/297**。

## 0.15.0 — 2026-11-17（主动性修复 + 生活日记与流水面板 + 双扩展日记分流）

1. **修跨关机睡眠结算丢失**：`normalize()` 不再提前清空已过醒来时刻的 `asleepFrom` / `asleepUntil`，交由 `advance()` 按实际睡过的钟点补完精力后再清空，避免睡一宿重启被倒扣熬夜精力。
2. **修目标倒挂**：`fallbackGoal()` 在当前现金已够下一档押金时自动顺延到更高一档，不再一开局就挂着「钱够了」。
3. **提升低需求与出工主动性**：
   - 需求补回 `>= 45` 后解锁当日 `nagged` 锁；新增跨 `CRITICAL (15)` 独立 `flush` 提醒；`reportCrossed` 推送前校验当前最新值以防过期告警；`lowText` 超过 6 小时不再报「11/17 小时见底」劝退。
   - `ENV_PROMPT.md` 拆开「嘴上不报数」与「身体主动调用 `life_act` 照顾自己」。
   - `{{life.who}}` 与 `life_status` 显式标出今日出工状态与收支，白天（09:00–17:00）精力充足且未出工时推一次 `life.day`。
4. **新增生活日记与独立 WebUI 面板**：
   - 新增 `life_diary_write` / `life_diary_read` 工具与按月存储（`YYYY-MM.md`），支持热改配置 `worlds.life.diaryDir` 自定义保存路径。
   - 新增独立 WebUI 面板 `diary`（「生活日记与流水」），展示第一人称生活日记与从「她此刻」迁出的最近流水与经历。
   - 双扩展联动：同时开启旅行扩展时，在外旅行写旅行日记，在家过日子写生活日记。

## 0.14.0 — 2026-11-17（见识会退，干活也长见识）

Mr.Q 两条修正：

> 「见识这项我认为还是要削减，书你不看不学的话还是见识会降。」
> 「见识其实在工作的过程中也是能增长的，而且越高级的工作增长应该越多。」

0.13.0 我做成了「只增不减」，理由是「掉下去等于知识忘光了」。**这个理由站不住** ——
忘一些和忘光不是一回事，而一条只增不减的数值，等于没有维护成本，也就没有「要不要坚持学」这个取舍。

### 见识会退

`KNOWLEDGE_DECAY_PER_HOUR = 0.05`（一天 1.2），在 `advance()` 里按**总时长**扣
（睡觉也在忘 —— 娱乐和社交「睡着不消耗」是因为它们是活动，见识是痕迹）。
**不乘住处减免**：好房子挡得住潮气，挡不住脑子生锈。见底停在 0。

三个数必须同时成立，0.05 才站得住：

- 三天不读退 3.6 —— 有感觉；
- 一个月退 36 —— 「考完证就荒废」有代价；
- 一天读一次净赚 **4.8** —— 读书仍然划算。

### 读书涨得更多（4 → 6）

加了衰减还留 4，等于「读一天 +4、放四天掉 4.8」，读书连维持都做不到 —— 那就没人会去读。
6 点正好抵消五天。

### 出工也长见识，越高级越多

`JobDef['load']` 加 `know`：零工 **0** / 熟练 **0.5** / 有证的活 **1** / 专业 **1.5**。

- 搬货搬一年还是搬货，所以零工不长；带病人、算账、教课，干一天长一天；
- **压得比读书低**（读书一次 6）：专心学永远比边干边学快，否则「读书」这条路就是多余的。

两者可以叠加：白天出工 +1.5，晚上读一小时 +6，一天涨 7.5，扣掉 1.2 衰减，净 6.3。

### 文案

`ENV_PROMPT` 第 ⑪ 条、`life_act` / `life_cert` 描述、`statusText`、`life.who` 全部改成
「读书和干活涨，不学还会退」。**数值变了，话说就得跟着变** —— 留一句「见识只增不减」，
她就会按错的前提算账。

新增测试：一天掉 1.2、掉到 0 停住不为负、零工不长、专业岗长但少于读书。

## 0.13.0 — 2026-11-17（读书涨见识，考证不再交钱就发证）

Mr.Q：「加娱乐，娱乐的同时还能增长见识（考证的前提，见识越高考过的概率就越大）。」

### 新动作 `study`（看会儿书）

不花钱、一小时、精力 −3，**补娱乐 20**（比「找点乐子」的 38 少一半多 —— 那是玩，这是啃），
**涨见识 4**。免费是有意的：一个要花钱才能长见识的世界，穷的时候就被锁死在这条路外面，
那不是取舍，是门槛。

### 见识是新的慢变量，不是第六条需求

`state.knowledge`（0–100）。**没塞进 `vitals`**：五条是会掉、会触阈值、
每回合被念一遍的需求；见识是积累，掉下去等于知识忘光了。它更像 `job.days`。

> ⚠ 上面这句在 `0.14.0` 被 Mr.Q 推翻了：**见识也会退**。保留原文是为了留下改动痕迹 ——
> 「只增不减」的判断错在把「知识不会突然清零」推成了「知识不需要维护」。

读一次 +4 是倒推的：厨师证要 40 → 读十天；会计证 65 → 十六天。
**跟「出满 30 天工才能接熟练活」同一个量级** —— 两条升级路（手艺 / 文凭）该差不多长。

### 考证从「交钱必成」变成真的考试

`certChance(knowledge, need) = clamp(0.15 + 0.75 × 见识/门槛, 0.15, 0.9)`

| 证 | 钱 | 要见识 | | 证 | 钱 | 要见识 |
|---|---|---|---|---|---|---|
| 护工证 | 400 | 20 | | 社工证 | 550 | 45 |
| 电工证 | 450 | 30 | | 教师资格证 | 700 | 55 |
| 驾照 | 600 | 30 | | 护士执业证 | 800 | 60 |
| 厨师证 | 500 | 40 | | 会计证 | 750 | 65 |

**门槛按难度定，不按价格**：驾照 600 只要 30（练就会），社工证 550 要 45（读的东西比驾照厚）。

- **报名费先交，考不过不退** —— 这是这条路上唯一的风险，也是「先读书还是先攒钱」成立的原因。
- 见识为 0 也有 15%（有人就是蒙得过）；够了到 90%，**永远不到 100%**。
- **一天一张证只考一次**（`state.certLast`）。不加这道闸，考砸之后会连着再考，
  钱照扣，几次烧光 3000，用户看到的是「她在考证中心反复刷卡」。
- 考砸要挂坏情绪（`cert-fail`）并记进 `tellable`。不挂的话这件事在她心里等于没发生，第二天原样再来。

### 四个出口都补上

- `life_status` / `statusText`：多一行「见识：X（考证能不能过看它，读书涨）」
- `envPromptVars` 的 `life.who`：带见识
- `life_act` 回执：读书后报「见识到 X 了」
- 面板 `web/panel.js`：职业卡多一格见识（`panelSnapshot` 同步加字段）

`describe.json` 的 `life_act` 枚举加 `study`。

新增测试 `[44]`：读书涨见识/封顶、概率曲线四点、考砸不退钱/挂情绪/当天不能重考/次日可考。

## 0.12.0 — 2026-11-17（吃分三档 / 住处减免 / 出工耗五条 / 提醒带体感）

### 吃分三档（Mr.Q 定的调性）

原来只有「吃一顿 15 元回 30」和「将就吃一口 0 元回 12」—— 2880 块和 200 块吃的是同一顿饭，
「挣得多一点就能吃好一点」这条最直接的因果断在中间。

现在是三档，价和回报都照他给的数：

| 动作 | 花费 | 饱腹 | 情绪 |
|---|---|---|---|
| `feast` 吃顿好的 | 40 | +50 | 舒服，心里也顺 |
| `eat` 吃一顿 | 15 | +30 | 不挂（「心情一般」不是一条情绪） |
| `instant` 随便吃点 | 0 | +15 | 凑合一口，心里不是滋味 |

`instant` 从 12 提到 15：三档拉开之后 12 和 30 差得太远，那是「吃与不吃」，不是「吃得好不好」。

### 阈值提醒带体感

`life.low` 的正文按他的原话重写 —— 原来只给「还能撑几小时 + 哪个动作回多少」，
她读得懂算术却不知道急不急。现在每条都多一句「那时候你会怎么样」
（饿得心里发慌 / 连抬手都嫌沉 / 身上发黏 / 坐着也不是站着也不是 / 屋里静得能听见喘气）。

### 住处减免五条衰减（除了精力）

`HOME_TIER_RELIEF`：城中村 1 → 老小区 0.92 → 新小区 0.84 → 别墅区 0.75。
**精力一分不减** —— 房子挡得住潮气、油烟、吵闹，挡不住你自己干了一整天活。
`lowText` 里的「还能撑几小时」一并按实际速率算（否则别墅区说 2 小时、实际 3 小时，那就是假话）。

### 出工也消耗饱腹

`jobs.ts` 的 `load` 补上 `food`（零工 12 → 专业 18）。原来干一整天活回来不饿，
三顿饭跟出不出工没关系，口粮就成了纯背景开销。

### 三处修正

- **睡着跨的线不再丢**：`crossed` 是一次性的，原来睡着时直接丢掉，醒来那一跳判的是
  「这一跳跨没跨」，永远轮不到它 —— 她每天睡八小时，三分之一的越线被静音。
  现在记进 `LifeState.deferred`，醒来（tick 或工具入口）合并补发。
- **目标不再丢**：实测存档里 `goals` 是空数组，于是 `{{life.goal}}` 空着 ——
  攒钱这件事在她的世界里不存在，出工 0 天、进项 0 元。`normalize` 现在按当前住处
  指向上一档补一条（已住别墅区则不补）。
- **`describe.json` 的 `life_act` 枚举补齐**：原来只有 7 个，缺 `feast` / `cook` / `drink`。

### 与旅行联动

- `life-public.json` 的 `travelAllowance` 由现金 50% 提到 **70%**（留三成吃饭交房租）。
- 广播里仍然只有余额；`statusText` 多一行「出门能动用的：X 元」和「旅行那边记账着没有」。

新增测试：三档饭价、住处减免（精力不减）、出工掉饱腹、`deferred` 落盘、目标兜底。

## 0.11.1 — 2026-11-16（条子结算后归档：判重表被截断也不会重复扣款）

`life-pending/` 的条子原来只靠两道**会截断**的窗口防重复：

- `spendApplied` 判重表只留 120 条（`world.ts`），
- 广播给对面删文件用的回执 `recentSettled` 只留 40 条。

对面扩展停一阵再回来，回执早被冲掉，老条子不知该不该删，文件就长期留在目录里；
等结算次数超过 120，最早的 id 被挤出判重表 —— **同一张条子会被再扣一次钱**。
而且 `appendLedger` 判重拦的是**记账**、拦不住**扣款**，重复扣的那笔在流水里还看不到。

现在每结算一条（applied / rejected 都算），立刻把条子挪进 `life-pending/done/`。
`readPendingRequests` 只读 `.json`，**已结算的条子根本读不到**，判重表截不截断都无所谓；
文件留在 `done/` 里，照样能查账。

`test/smoke.mjs` 补三条：条子离开 pending 目录、归档进 done/、**判重表被清空也不重复扣款**。

## 0.10.4 — 2026-11-15（工具入口推进时补上阈值提醒 / 运行时产物移出仓库）

### 工具入口推进时间时，掉过线的提醒会被吞掉

0.10.3 给五个动作工具入口加了 `settleBeforeTool()`（先推进时间再动手），
但它只处理了**饿醒**，把 `crossed`（掉过线）丢了。

`crossed` 判的是「**这一次推进**跨过去的那一下」，不是「现在低」（卷二 §4）。
被工具里的 `advance()` 消费掉之后，`tick` 再也看不到 —— 下一次比较时已经是低值。

真实后果：关机一夜，早上开机第一件事就是调工具，于是**她饿了一夜，一句提醒都没有**。

现在把阈值提醒和饿醒推送抽成 `reportCrossed()` / `reportHungryWake()`，
`tick()` 与 `settleBeforeTool()` 走同一套。两处各写一遍，迟早有一处漏 —— 这次漏的就是它。

补了第 [35] 组：六小时前饱腹 35、开机第一件事是吃饭，断言提醒仍会发出。

### 仓库里不再带她的运行时状态

`life-public.json`（广播给 journey 的公开快照）在 0.10.3 被误提交。

它是 `dataDir` 的产物，不是源码 —— clone 下来不该带着别人那条鱼的时间戳。
已 `git rm --cached`，并连同 `life-spend-settled.json`、`life-spend/` 一起进 `.gitignore`。

> ⚠ `.gitignore` 对**已跟踪**的文件无效，这一条必须靠 `rm --cached` 才真的生效。

## 0.10.3 — 2026-11-15（睡觉按钟点结算 / 睡着时动作全禁 / 会被饿醒）

### 睡觉：一条都不再白送

2026-11-15 Mr.Q：「充足的睡眠应该能增加一点娱乐，回复一点心情……睡觉时五个状态除了饱腹，都应该被锁定。」

上一版留了两个真问题，这一版一起修：

- **`sleep` 在睡下那一瞬间就把 +80 打进精力。** 睡十秒起来也拿满 —— 那不是睡觉，是免费回血按钮。
  现在改成按**睡过的钟点**结算：每小时 +10，八小时 +80，睡两小时只 +20。
- **睡着那八小时 tick 照常扣五条。** 实际账面是「+80 之后再被扣掉 36.8，到手 43」，
  而提醒里写着「睡一觉回 80」—— 等于对她说了假话。现在 `advance()` 把
  `[updatedAt, now]` 切成**睡着 / 醒着**两段，各用各的速率。

| 需求 | 醒着（每时） | 睡着（每时） | 为什么 |
|---|---|---|---|
| 饱腹 | −3.6 | **−3.6** | 饿着睡，醒了更饿。照常掉 |
| 精力 | −4.6 | **+10** | 不是锁死，是另算回升 —— 锁死等于「暂停」，不叫睡觉 |
| 清爽 | −2.6 | **−1.0** | 掉，但慢。八小时正好 −8，和原来那条「睡醒有点乱」是同一个数，只是现在按钟点摊 |
| 娱乐 | −2.8 | **0** | 睡着不闷 |
| 社交 | −1.8 | **0** | 睡着不少谁说话 |

**娱乐不加。** 给 `sleep` 开 fun 的口子，就出现「靠睡觉刷娱乐」—— 一天睡两觉，22 块钱的
`play` 省了，那条动作就废了。睡醒的舒服是 **moodlet**，不是 fun 条。

### 情绪挂在醒来那一刻，不是睡下那一刻

`ACTS.sleep.mood`（「睡够了，脑子是清的」，4 小时）原来在**睡下瞬间**挂上。她睡 8 小时 ——
第 4 小时情绪就过期了，醒来手里什么都没有。**「睡醒心情好」在老版本里永远不会发生。**

现在醒来挂，三种：睡够 / 没睡够就起 / 饿醒。

### 睡着了，动作全禁 —— 但必须留一条醒的路

- `life_act`（除 `wake`）、`life_work`、`life_cert`、`life_move`、`life_out` 全部拒绝，
  话里带路：「还有 N 小时。要起来就用 `wake`，不过没睡够的那部分不补。」
- ⚠ **`wake` 是这次必须一起加的**：原来「醒」靠「做别的动作」触发，
  一旦所有动作都被禁，她就永远醒不过来 —— 死锁。
- **想法类不禁**（`life_habit` / `life_watch` / `life_want` / `life_ask` / `life_pledge`）：
  躺在床上有念头不叫「动作」。
- `life_status` 不住手，但它现在会写一行「在睡：还有 N 小时」——
  不写的话她读状态时跟醒着一模一样，明明躺着却以为自己能出门。

### 他说话不算叫醒（同日 Mr.Q 追加）

> 「用户跟她说话我建议她基本不醒……我的建议是除非用户有明确的指令让她醒来，她就不会醒（判断由她来做）。」

一句闲聊就把睡眠清掉的话，`asleepUntil` 这个广播出去的信号就没有意义了 ——
journey 拿到的「她在睡」随时可能是假的，那还不如不给。

三处同时写死：

- `ENV_PROMPT` ⑧：他说话只是「在梦里听见有人说话」，应一句就行；只有他**明确让她起来**
  才需要考虑，而且**起不起还是她定**（「我再睡一会儿」不算食言 —— 她本来没答应过要起）
- `life_status` 的「在睡」一行末尾：「**他跟你说话不算叫醒**」
- `asleepRefusal` 的拒绝话末尾：「他随口一句不算叫你起来，起不起你自己定」

**技术上不加门。** 代码读不到他说了什么 —— 这一层判断只能交给她，
所以只能落在她每次都看得见的两个地方：常驻提示词，和她自己读的状态。

### 会被饿醒

饱腹掉到 `CRITICAL`（15），这一觉睡不到点就醒。这是「睡前该吃点东西」唯一的落点 ——
不做的话，睡前饱腹 20 睡八小时毫无后果，睡觉就成了一个免费的时间加速器。

饿醒只在 tick 里推一条（`life.low`），自然醒不推：每八小时来一条「她醒了」是报站。

### 睡着时不推阈值提醒

半夜被自己的饥饿叫醒，那不是提醒，是打扰。`crossed` 照记（那是事实），
只是不在她睡着的时候说出来 —— 醒来仍低自然会提。

### 老档

`asleepFrom` 是新增字段。旧档只有 `asleepUntil`，用 `updatedAt` 当起点补
（旧版 `sleep` 也会把 `updatedAt` 写成入睡那一刻，之后每次 tick 推到最近结算点，
所以只会算短、不会算长 —— 宁少不多）。补不出来就当她醒了，不猜。

## 0.10.2 — 2026-11-15（睡眠窗口广播 / 本城热改 / 凌晨去重修复）

### 睡眠：真的占八小时，并且广播出去

2026-11-15 Mr.Q：「睡眠时禁止 journey 的出发。」

原来 `sleep` 只做一件事：精力 +80。`ACTS.sleep.minutes` 这个字段**全项目没有一处读它**，
也没有「她在睡」这个状态 —— 她说「我去睡了」，下一秒就能继续做事。

现在：

- `sleep` 写入 `asleepUntil`（真实时间 +8 小时）；**任何别的动作都清掉它** ——
  起来吃了东西、洗了脸，那就是醒了，不该还挂着窗口把别人的出发拦着
- tick 与 `life_act` 落盘后均立刻广播 `life-public.json`（`{ schema: 1, asleepUntil, updatedAt }`，`.tmp` + rename 原子写）。
  这是本扩展**第一次对外写公开快照**，按卷二十只放事实，五条、钱、职业都不给
- 睡觉从 7 小时改成 8 小时 —— 那个字段第一次真的生效
- `life_act` 的描述写明代价：睡八小时，这期间旅行那边不会出发

### 修复

- `tick()` 写入 `state.nagged[key]`（`life.low` 与 `life.goal`）改用 `localDateKey(now)`，与 `shouldNag()` 的本地日期口径对齐，修复凌晨 0–8 点同一本地日内重复推送
- `tick()` 补上 `homeCity` 热改监听，修改「她住的那座城」无需重启即可生效；日志与灯提示区分 `own` 与 `builtin`

### 本城：填了就用你填的

**用户原话**：「不能学一下 journey，服务器空着就是在用户填的城市，填了服务器才是服务器的城市嘛。」

原来的三条路只有两条：**配了服务器**用服务器的城，**没配**就落回内置的「芦花塘」——
中间那一格（本机填一座真实的城）根本不存在。一个人没配服务器，就被塞进了一座他没选过的虚构城。

现在按 journey 那套：

| 优先级 | 条件 | 结果 |
|---|---|---|
| 1 | 配了 `townUrl` | 服务器说了算（「所有人住同一座城」的用法） |
| 2 | 没配服务器、填了 `homeCity` | **用他填的**（北京、成都、兰州都行） |
| 3 | 都没填 | 内置的芦花塘（这才是兜底，不是默认） |

- 新配置项 `worlds.life.homeCity`（「她住的那座城」），`x-hot` 置顶。
- 服务器不通时**退他自己填的城**，不是退芦花塘 —— 他填了北京，服务器超时不该让她住回塘里。
- 街名不替他编：只填了城名时 `streets` 为空，提示词说「街名还没定，你自己走着看」，不再输出一个空的「城里有：」。
- 面板来源标签加一档：服务器的城 / **你自己填的** / 内置的（`townOwn` 键；不复用 `own`，那个键是住房的「买下的」）。
- 冒烟新增 6 条：四种组合 + 服务器不通时的兜底。

## 0.10.1 — 2026-11-15（提示词自相矛盾 + describe 单源化）

- `ENV_PROMPT.md` 删掉「你看不到的东西」里那条「**钱。账本还没接上来**」——
  账本早就在，这条和正文那句「钱是真的会花完的」直接打架，
  她照着念会出现「我手上有 2998，但我说我看不到钱」。
- 工具表补 `life_move`（一直存在，只是没写进提示词，她不知道自己能搬家）。
- 事件表补 `life.goal`。
- `LIFE_DESCRIBE` 改成直接 `JSON.parse` 读 `describe.json`：原来两份手抄，
  加 `life_cert` 时只改了磁盘那份，`verify-world` 当场报「def.describe.tools 缺 life_cert」。
- 冒烟 139/139、自检 37/37。

## 0.10.0 — 2026-11-15（职业分档：门槛决定工资，考证要花钱）

**用户意见**（Mr.Q）：

> 「每个职业获得工资应该不同才对，包括职业的执业资格，经验要求越多的工资越高。」

在那之前只有一格 `job.daily = 120`，硬编码在 `state.ts` 里。搬货和会计拿一样的钱 ——
「职业」这个词在她身上不成立，`job.what` 一直是一句随口说的话。

### 一、四档，按「攒钱的速度」分，不按体面分

城中村一天要 60（三顿 45 + 房租 15），老小区押金 2400。四档的差别是**多久能搬一次家**：

| 档 | 日薪 | 城中村净剩 | 攒 2400 要 | 例子 |
|---|---|---|---|---|
| 零工 | 80–95 | 20–35 | 70–120 天 | 搬货、看店、端盘子、送外卖、发传单 |
| 熟练 | 130–150 | 70–90 | 27–34 天 | 后厨帮工、装修小工、跑腿、摆摊（要干满 30 天） |
| 有证 | 210–240 | 150–180 | 13–16 天 | 护工、网约车司机、厨师、电工 |
| 专业 | 300–340 | 240–280 | 9–10 天 | 护士、代课老师、会计、社工（证 + 30 天工） |

十八种。方案里那个 66 种是三四期的事 —— 先把「门槛决定工资」立住，新的往里加一行就够。

### 二、门槛必须能兑现：加了 `life_cert`

不然「我有护工证」只是一句话，她第一天就能这么说，那张表就是摆设。

- 证要**花钱考**（护工 400 / 驾照 600 / 厨师 500 / 电工 450 / 护士 800 / 教师 700 / 会计 750 / 社工 550），
  扣精力 20，**不占出工日**（占的话 `job.lastAt` 一个字段两种含义，迟早出错）；
- 拒绝的时候说清**缺哪张证、多少钱**，不只说「你不行」；
- 经验门槛用 `job.days`（她出过几天工，代码一直在记），不靠她自述。

### 三、高薪有代价（Mr.Q 选的第 2 条）

光涨工资而物价不动，「攒钱搬家」这条线两周就走完了，之后钱对她没有意义。
所以档越高，这一天占得越满：

| 档 | 精力 | 清爽 | 娱乐 | 社交 |
|---|---|---|---|---|
| 零工 | −34 | −16 | −10 | 0 |
| 熟练 | −36 | −18 | −12 | −4 |
| 有证 | −40 | −20 | −16 | −8 |
| 专业 | −44 | −22 | −20 | **−12** |

零工沿用老数字，老存档的体感不会突然变。专业岗扣社交 —— 一整天不在家，谁也没见着。

### 四、收旅行扩展递过来的花销

Mr.Q：「journey 没开钱，鱼生这边的钱该怎么算」—— 那边现在会往 `life-spend/<id>.json`
递条子（`payFromLife` 打开、且本扩展在场时）。这边读、判重、扣、回执。

三条边界，每条都有测试：

1. **同一张条子不重复扣** —— 判重表 `spendApplied` 和扣钱在同一次 `save()` 里落下；
2. **不扣成负数** —— 钱不够就扣到 0，并留一句「没付清」（欠债是另一套系统，一期不做）；
3. **数不对的条子回 `rejected`** —— 用文件名当 id，不然那份文件在对面永远删不掉。

判重逻辑抽成了纯函数 `applySpend()`，理由是这条路的错法很贵（重复扣钱），
抽出来才能在冒烟里一条条试，不用起一个 World。

### 五、面板：版本徽章 + 两个新容器

Mr.Q：「把版本号更新放在 webUI 的表头，想去哪，职业的容器也得加进去。」

- **版本徽章**：写在她名字后面（`v0.10.0`，灰的）。知道有新版才变实心胶囊
  （`v0.10.0 → v0.11.0`，红底）—— **查不到就只说自己的版本，不写「已是最新」**，
  「不知道」和「是最新」不是一回事。检查逻辑照 journey 那份搬过来
  （`src/version-check.ts`，三小时一次，不拖慢面板）。
- **职业**：什么活、一天多少、出过几天工、手上有哪几张证。原来这一格只藏在
  「她是谁」那段文字里，一眼看不出她今天有没有活干。
- **想去哪**：`life_want` 加了 `kind`（`thing` / `place`），同一个池子两种东西，
  面板上分两栏 —— 「想买什么」和「想去哪」不是一件事。老存档没有 `kind`，一律当东西。

**顺手修的一个真 bug**：面板快照里 `workedToday` 原来用 `now.toISOString().slice(0,10)`
（UTC 日期）去比 `job.lastAt`（本地日期），GMT+8 的凌晨 0–8 点会判成「今天还没出工」。
卷二专门记过这个坑，这一处漏了。

**另外**：版本号原来在 `world.ts` 里硬编码一份（`'0.9.1'`），和 `package.json` 各存一份 ——
这次升 0.10.0 差点只改一处。现在改成从 `package.json` 读（`import.meta.url` 定位），读不到兜底 `0.0.0`。

### 兼容

- `job` 加了 `id` / `certs` 两格，老存档读进来是空串和空数组，`daily` 保留原值；
- 表里没有的活（她自己随口说的）**仍按 `daily` 算**，不降到 90 —— 她什么都没改，工资不该突然变少；
- `describe.json` 补 `life_cert`（11 个工具，自检 33/33）；`ENV_PROMPT.md` 的工具表补了分档与考证。

### 验证

冒烟 **139 条全过**（新增 26 条：分档价、无证被拒且说明补法、考证扣钱、重复考被拒、
经验门槛、专业岗掉社交、钱不够不扣钱）。装载自检 33/33。

### 还没做

66 种职业、五条通道、完成度系数（三四期）。另外「工资涨了物价不动」这个隐患还在 ——
新小区日租 87、别墅区 260，**住别墅要日薪 400 才不越住越穷**，最高一档得等真正的高级职业。

## 0.9.1

**标签改成市场认识的词 —— 之前搜不到。**

`cortico.tags` 原来是 `['companion', 'life']`。而 **`life` 不在市场词表里**
（`Pal-AI-Lab/cortico-extensions` 的 `TAGS.md`，29 个 tag，没有它）。
**市场是按 tag 分组和筛选的，所以搜「生活」「陪伴」根本找不到这个扩展。**

现在是 `['companion', 'internal-state']`：

- **`companion`** 正是它的位置 —— 词表的定义就是「mood, affinity, **daily routine**, sense of time, speaking first」，一条不差
- **`internal-state`** 是**该自己声明的劝告标签**：这个扩展确实在 World 里管着 bot 的内部状态（五条需求、情绪、说好了的事），脱离 bot 自己的 Memory。不声明等于「未声明、也未审核」，而那句提醒是使用者该看到的

`keywords` 也补了 npm 侧的搜索词（`life-simulation` / `daily-life` / `needs` / `mood` / `routine`）——
市场不看它，但在 npm 上搜得到。


## 0.9.0

**灯的说明补全了 —— 灰的到底要不要管。**

原来每盏灯的 hint 只说了「现在什么状态」，没说「这算不算故障」。用户看到灰点，第一反应是「是不是坏了」，而灰的多数情况恰恰是「没启用，不用管」。

- 每盏灯的 hint 都补了「要不要管」和「怎么办」。
- **面板底部加了一块「扩展名旁边那三盏灯怎么看？」**（默认折叠）。那三盏灯是宿主画在扩展名旁边的，鼠标悬停能看到原因 —— 但**没人知道要悬停**。
- 说明三个颜色的含义：绿=上次是好的 / **灰=没启用，不是坏了** / 红=配了但用不了。


## 0.8.0

**扩展名旁边加了三盏灯。**

| 灯 | 绿 | 灰 | 红 |
|---|---|---|---|
| **过日子** | 刚刚还在动 | —— | 已经 N 分钟没推进了 —— 她没在过日子，五条也不会再掉 |
| **本城** | 从你的服务器读到了 | 用内置的芦花塘（**没配，不是故障**） | 配了地址但读不到 |
| **旅行** | 知道她在哪 | 没装旅行扩展（**不是故障**） | 旅行那边 10 分钟没更新了 |

- 灰和红是两件事：**灰是「没启用」，红是「配好了但用不了」**。全标成红的，用户会去修一个没坏的东西。
- 「过日子」那盏最要紧：定时器挂掉、Core 被系统挂起的时候，面板上五个数字还是最后的样子，**看起来一切正常，其实她已经不动了**。

**顺带修了一个会让这盏灯点不出来的问题：** `readTown()` 原来把「没配地址」和「配了但连不上」都退成内置，面板上永远显示「内置」，看起来像你没配。现在两者分开（`builtin` / `failed`），红绿才有意义。


## 0.7.2

> **0.7.0 / 0.7.1 / 0.7.2 内容相同。** 0.7.0 发布后 registry 落库花了超过八分钟，
> 我按「四分钟没变就算失败」判了死，重发时撞上 409 Conflict，才多占了一个版本号。
> 先前这里写着「被 staged publish 占住」，那是误判 —— npm 没有卡住，是我等得太短。


## 0.7.1

**搬家这件事，她自己决定。**

- 钱攒够了会推一条 `life.goal`：只说「要的钱有了，手上多少」，**不说「去搬吧」**。
  搬不搬、什么时候搬，她自己看 —— 户型合不合适、要不要再攒点买下来、这阵子想不想折腾。
- `life_status` 里写「钱够了，还没办」，不再写「还差 0」——「还差 0」读起来像没到。
- 一天只提一次，不重复。
- 面板上「搬过去」那个按钮是他替她按的，跟她的决定不是一回事，提示词里写清了。

**面板底部加了反馈栏。**

- 「复制诊断信息」把版本、城、住处、五条、局面复制到剪贴板（**不带任何身份信息**）。
- 两条 https 链接去 GitHub 开 issue，预填了 title。
- 不用 `mailto:` —— 宿主只放行 http(s)，点了静默无反应比没有按钮更糟。


## 0.6.0

**旅行扩展那边开始认识「芦花塘」了。**

- 现在可以把旅行扩展的「从哪儿出发」填成「芦花塘」，她在那边的城名、日记、照片地点就会写这个名字，
  而天气、票价、景点、生图全按兰州算（别名，不是造一座空城）。
- 代价写在设置页里：她的足迹从此写「芦花塘」，只是名字变了，人还在那座地理城市里。
  **不填就完全不变** —— 默认行为一字未动。
- 设置页在「她住的那座城，由谁来定」那一栏补了怎么做的说明。


## 0.5.0

首个可发布的版本。

**她的身体**
- 五条需求（饱腹 / 精力 / 清爽 / 娱乐 / 社交），按**真实时间**衰减，关机也照样掉。
- 三层数值：条（需求）/ 状态（感冒、过劳）/ 情绪（带来源与过期时刻，过期按真实小时）。
- 离线推演：每满 24 小时精力补到 85（她睡了），总时长封顶 7 天。**只补精力** —— 吃饭洗澡娱乐社交不凭空补，补了就等于替她过了日子。

**她的日子**
- 七个「做」的工具：吃 / 睡 / 洗 / 玩 / 见人 / 出门 / 顶一天活。
- 住处四档（城中村·老小区·新小区·别墅区）× 租 / 买，要押两个月，老房子的押金不退。**往低处搬是允许的** —— 钱紧时搬回城中村是唯一能自救的动作。
- 账：现金、进项、花销；房租按天折算扣，扣到 0 为止不变负数。
- 目标带进度，达成之后不再按余额算（花钱达成的目标不能用「还剩多少钱」判进度）。

**三层意向**
- `wants` 想要（可以永远不兑现）/ `pending` 悬着（必须有卡点，悬满 7 天自己消）/ `pledges` 说好了（到期没做不自动删，变成一笔欠着的）。
- 这一层是治「空话问题」的：她说出口的事，世界里必须有对应的东西记着。

**她记着你哪天来过**
- 只看会话文件的 mtime 变了没有。**不读内容**，**不数条数** —— 数不清的东西就不数。

**面板**
- 「她此刻」：她是谁（在做什么 / 住在哪 / 手上有多少 / 你这几天来过几天）、五条、目标、住处四档、身上和心里、常态 / 留意 / 想买什么 / 悬着 / 说好了。
- 全页只读，**唯一例外是「搬过去」** —— 她自己也有同一个动作，价先说清，按钮旁写明「这是你替她搬」。

**和别的扩展**
- 装了旅行扩展：读她在哪座城、那边几点、在不在路上（只读，位置只有一个来源）。没装就是「不知道在哪，日子照过」。
- 配了本城服务器：城名、街名、城规从 `GET /town/info` 读，在管理页 `/pets` 的「本城」页签改。

**城：芦花塘**
- 早市街 / 灶前巷 / 望水坡，四条城规。第一条「塘里的不吃塘里的」不对应任何机制 —— 它是这个世界的底线。
