# handoff · life 熬夜概率生病 + sleep_deprived + 农副铺文案（单 4）

- 状态：待验收
- 基线：`main` @ `3f68ceb`，工作区干净；交付分支 `main`，本地提交不 push
- 实现依据：`D:/coopanion/coopanion-life-journey/.agents/plan/life-sleep-debuff-and-shop-copy.md`

## 一、改动清单（文件:行）

### 核心逻辑
- `src/state.ts:321` — `Condition['id']` 新增 `'sleep_deprived'`；**未**加入 `SICK_REST_IDS`（`src/state.ts:1342` 仍为 cold/overwork/exhausted），故非闭门。
- `src/state.ts:758` — `LifeState` 新增可选持久化字段 `lastExhaustRollAt?: string`。
- `src/state.ts:1018-1026` — 新增导出常量 `SLEEP_DEPRIVED_HOURS=14`、`STAY_UP_SICK_PROB_NIGHT=0.20`（00:00–05:59）、`STAY_UP_SICK_PROB_DAY=0.10`、`STAY_UP_SICK_PROB_ESCALATE=0.50`、`EXHAUST_ROLL_COOLDOWN_MS=4h`。
- `src/state.ts:1321` — `AdvanceExt` 新增可测 `rnd?: () => number`（默认 `Math.random`）。
- `src/state.ts:2188-2190` — `normalize()` 校验 ISO 合法后原样保留 `lastExhaustRollAt`，重启不丢冷却。
- `src/state.ts:3444-3458` — 活动正向收益乘 `0.85`，与 hangover `0.75` 并存取 `Math.min`，不叠乘。
- `src/state.ts:4578-4589` — 自然醒按 `woke.hours >= 6 && woke.reason === 'enough'` 自愈（读整觉时长，**不读**单拍增量 `sleepHours`），移除并进 `recovered`。
- `src/state.ts:4610-4646` — 替换原「必然生病」：前置条件 `!isSleepingNow && !has(exhausted/overwork) && energy <= CRITICAL && 4h 冷却就绪`；掷骰当下写 `lastExhaustRollAt`；已带未过期 `sleep_deprived` 用 0.50 升级，命中移除并挂 36h exhausted，未命中刷新 14h；否则按夜 0.20 / 昼 0.10 命中挂 exhausted、未命中挂 14h sleep_deprived。
- `src/state.ts:4827` — 心情漂移接入 `hasSleepDeprived`。
- `src/state.ts:5737-5744` — 主动 `wake` 按 `(now - asleepFrom) >= 6h` 自愈，回执写入「睡够了一觉，熬夜的昏沉缓过来了」；`asleepFrom` 缺失不自愈。
- `src/mood-facets.ts:462,512,558` — `BodyMoodDriftContext` 新增 `hasSleepDeprived`，`focusTarget -14`、`fatigueTarget +14`；`conditions.length>0` 的 cozy/gloom 与 `hasBadCond` 评级 -0.16 自动复用。
- `src/world.ts:83` — 导入 `SICK_REST_IDS`；`src/world.ts:3436-3446` — `settleAdvanceEffects` 按 `SICK_REST_IDS.has(c.id)` 分流：闭门重病维持原 `life.sick` 话术；轻量态推温和提示，正文不含「闭门静养/不能出门/看病」。
- `src/world.ts:202, 2357/2709/3790` — `LifeWorldOptions` 新增可选 `rnd` 并透传到三处 `advance()` ext（供世界级测试确定性注入）。
- `src/fish-shop.ts:199,210,212,238` — produce/craft/drink 文案统一为 `· 逛店搭话 社交+4`；`src/fish-shop.ts:334` — produce 回执追加「逛店跟店主搭了几句话（社交+4）」，`qty=3 → 入篮 6 份、社交仅 +4` 的既有语义不变。
- `web/panel-3.0.3.js:2197-2210,2327-2339` — `now` 页紧邻 careBanner 新增轻量状态芯片，渲染非闭门且未过期的 `d.conditions`（文案 + 剩余小时），沿用 `lf-chip` CSS 变量，无裸写色值。
- `package.json:3,41,49,53` — `version: 3.0.3`、`cortico.webUiClient: web/panel-3.0.3.js`、中英描述内面板路径同步。
- `ENV_PROMPT.md` — 未改：已确认 `life.state` 透出全部 `conditions.text`，且 `:35` 闭门名单仅 cold/overwork/exhausted，不与 `sleep_deprived` 冲突。

### 测试
- `test/sleep-deprived-and-shop-copy.test.mjs`（新建）— 判据 1–5 共 5 条专项断言。
- `test/stage23.test.mjs:2897` — 既有「低精力必挂 exhausted」用例注入 `{ rnd: () => 0.01 }`，未删断言。
- `test/v224-fixes.test.mjs:589,626,646,659` — 同上 4 处注入固定 `rnd`（含世界级用例通过 `LifeWorldOptions.rnd`），未删断言。

## 二、面板 19 处替换逐文件清单（`panel-3.0.2.js` → `panel-3.0.3.js`）

| # | 文件 | 处数 |
|---|---|---|
| 1 | `test/batch1-foundation.test.mjs` | 1 |
| 2 | `test/image-prompt-center.test.mjs` | 1 |
| 3 | `test/phase2-systems.test.mjs` | 2 |
| 4 | `test/ui-v2.test.mjs` | 5 |
| 5 | `test/v2111-features.test.mjs` | 1 |
| 6 | `test/v2213-fixes.test.mjs` | 3 |
| 7 | `test/v222-fixes.test.mjs` | 1 |
| 8 | `test/v224-fixes.test.mjs` | 2 |
| 9 | `test/v302-shop-knowledge.test.mjs` | 1 |
| 10 | `test/workbench-buffs.test.mjs` | 1 |
| 11 | `test/workshop-v1.test.mjs` | 1 |
| | **合计** | **19** |

校验：`grep -rc "panel-3\.0\.2\.js" test/` 结果为空（残留 0）；`test/harness-sync.test.mjs` 三同步用例通过。

## 三、通过/失败计数

| 命令 | 通过 | 失败 | 跳过 | 退出码 |
|---|---|---|---|---|
| `npx tsx --test test/*.mjs`（全量） | 321 | 3 | 1 | 1 |
| `npx tsx --test test/sleep-deprived-and-shop-copy.test.mjs test/harness-sync.test.mjs` | 27 | 0 | 0 | 0 |
| `node --check web/panel-3.0.3.js` | — | — | — | 0 |
| `npx tsx scripts/verify-pack.mjs examples/sample_chengdu_pack --json` | status=ok | 0 | — | 0 |

全量 3 处失败均为跨仓前置条件 `HUB_ROOT` 未设置（本环境无 coopanion-hub 仓），并非本次改动引入：
- `test/v302-shop-knowledge.test.mjs:124`、`:260` — `assert.ok(hubRoot, '请设置 HUB_ROOT ...')`；
- `test/whale-integration.mjs:13` — 模块加载时 `join(process.env.HUB_ROOT, path)` 抛 `ERR_INVALID_ARG_TYPE`。
`test/batch3-fish-shops.test.mjs` 的跨仓用例因 `{ skip: !process.env.HUB_ROOT }` 正确跳过（即那 1 个 skip）。
单 4 专项与三同步 27/27 全绿；去掉上述 3 个环境阻塞用例后，其余 321 个用例全绿。

## 四、与策划单的偏差 / 需要复核的判断

1. **打包校验命令补齐参数**：策划单写 `npx tsx scripts/verify-pack.mjs`，但该 CLI 必须带 `<packDirOrZip>`，裸跑按设计输出用法并退出 1（原始输出见下）。改用仓库自带示范包 `npx tsx scripts/verify-pack.mjs examples/sample_chengdu_pack --json` 得到 `status: ok`（`workshop-v1.test.mjs:303` 同样以该示范包为基准）。
2. **跨仓用例未跑通**：`v302-shop-knowledge` 2 条与 `whale-integration` 1 条需 `HUB_ROOT` 指向已构建的 coopanion-hub；工作区与 D:/coopanion 下均无该仓，未擅自修改远程或拉取。按「跑不通的命令属于要报告的结果」原样保留失败输出，未改弱断言。
3. **旧面板文件保留**：按仓库惯例 `web/panel-2.x.js` 历史版本全部保留，本次采用「新建 3.0.3 + 活动指针切换」而非物理删除 `web/panel-3.0.2.js`；`test/` 下旧引用为 0，`CHANGELOG.md` 中历史版本字样按记录性质保留。
4. **`LifeWorldOptions.rnd` 为额外可测钩子**：策划单只要求 `advance(..., { rnd })`；为让 `v224-fixes` 中经世界 tick 触发的 exhausted 用例确定性通过，额外给 `LifeWorld` 加了可选 `rnd` 并透传 3 处 `advance()`，默认值仍为 `Math.random`，不影响生产行为。
5. **既有测试固定随机输入**：`stage23.test.mjs:2897`、`v224-fixes.test.mjs:589/626/646/659` 注入 `() => 0.01`（白天 10%、熬夜窗 20% 均命中病倒），断言原样保留。
6. **两处 mock 快照 `version: '3.0.2'` 未改**：`v2213-fixes.test.mjs:342/401` 是面板 mount 的假快照数据，不是 `panel-3.0.2.js` 路径引用，不在 19 处范围；不影响三同步。
7. **`sleep_deprived` 自愈措辞**：主动醒回执与温和通知使用新文案「睡够了一觉，熬夜的昏沉缓过来了」/「早些补个 6 小时整觉就能缓过来」，策划单未给定逐字文案，按语义实现。

## 五、原始输出（完整）

### 命令 1：`npx tsx --test test/*.mjs`
退出码 1；以下为完整输出（含 3 处失败段，未截断）。

```text
✔ 1. 内置 DLC 状态与 frozen_at 冬眠平移：停用 72h 后重开零补扣、锚点平移 +72h 且保留熟练度 (5.4686ms)
✔ 2. main_meal 独立第 5 正餐槽位：与 4 个工坊 Buff 共存不互相挤占，严格受 MERGED_GLOBAL_CAPS 钳制 (3.3755ms)
✔ 3. §3.5 心情轻柔化 + 疗愈回弹 + afterglow(2-4h) + mood_heal 橱窗 (7.5338ms)
✔ 4. 主菜 Buff 强于饮品 + 常态回复坏心情 + 宴席大餐/feast 驱散负面情绪 + 面板/总览显性展示 (7.1659ms)
✔ 1. 农牧熟练度留存本体 + Lv1-Lv5 臻品率阶梯 + 停用再启用 DLC 零丢失 (12.1839ms)
✔ 2. 年约月付(0.5月押金/提前退扣押金) + 公共牧场1号位 + 别墅3级场 + 半月后付雇员与出游临托 + 72h温柔生病与7天免疫 (1.9725ms)
✔ 3. 11 菜系 × 3 档 = 33 道（基线 RECIPES 保持 45 道）、1主+1辅解锁、每周¥30转行、跨系臻品<=15%与扁平披露 (8.5697ms)
✔ 4. 防自种材料 NPC 收购套利（0.60x 折价 + 每日 8 份 / 3 笔 / ¥120 硬截断 + 单机鲜蔬摊同步限流） (196.2947ms)
✔ 5. 16h 清醒期数值与作息不倒挂校验 (2.0123ms)
✔ Batch3 单元测试：6 业态目录、店名清洗、品质归一化与 NPC 四道防洪闸 (2.2441ms)
✔ Batch3 单元测试：跨鱼消费 5 类品落地（臻品透传、nonResellable 防洗白、main_meal 第 3 槽与 afterglow） (7.7084ms)
﹣ Batch3 跨仓 E2E：开店、mood_heal 橱窗、臻品透传、nonResellable、熟客集章、DLC 冬眠隐藏与 10 天零惩罚恢复 (0.0883ms) # SKIP
✔ Batch4：按开启态动态门控矩阵（默认 15 / 关日记 14 / 全功能开启 18 ≤ 18 / 含媒体管理 21） (41.0996ms)
✔ Batch4：6 大领域聚合工具 + 3 个收纳子动作完整分发闭环 (237.2634ms)
✔ Batch4：ENV_PROMPT.md 静态去噪（无动态摊位/汇率/旧地名）与 describe.json 净度门禁 (38.8112ms)
✔ 买生鲜原料：饱腹/娱乐/精力一点不动，只涨社交 (81.715ms)
✔ 回执把「还没下肚」说清楚（玩家困惑的正是这一点） (52.0296ms)
✔ 植物与动物扩充：35 种无鱼字种子、20 种养殖温和收成与池塘蚌类护栏 (6.8859ms)
✔ 三档 45 道菜谱与五大工作台 20 项配方：宴席门槛、制作闭环与 CareerOverview 透出 (7.396ms)
✔ 101 项职业城市限定 + 四维工作成本 + 30 天证书轻续期费 (10.459ms)
✔ 双城街市/特产总表（14 项）与 LifeWorld 工具/账本/防在途泄漏集成闭环 (257.5454ms)
✔ 复核 11 项问题全量回归（P0 #1-3 / P1 #4-8 / P2 #9-11） (753.3461ms)
✔ 主面板 now 支付宝资助二维码默认收起且展开时按需加载原图 (83.1223ms)
✔ 工坊做进作品仓：占满 minutes，且期间腾不出手 (3.1152ms)
✔ 工坊做完当场喝掉：一样要占时间 (0.7294ms)
✔ 开会做饭打包存着：也占时间（原来只有「做了就吃」才占） (0.9839ms)
✔ 辅料钱按成品估价算：低价配方往上补，不压低任何一项 (0.3047ms)
✔ 储物篮原料下架退回储物篮：份数与单份成本都还原 (2.1373ms)
✔ 成品菜格下架退回成品菜格：不折成原料、品质保留 (0.2934ms)
✔ 没有来源快照（现做现批）时如实说「没存货可退」，不乱造库存 (0.2943ms)
✔ 重复下架不会退第二次：来源快照耗尽后也不退 (0.9338ms)
✔ 来源快照还有余量时，重复下架也不退（守卫不能靠「正好耗尽」凑巧过） (0.4269ms)
✔ 端到端：挂摊扣掉的储物篮原料，下架后原样回到储物篮（回执要说清退了几份） (129.2793ms)
✔ 已经住进老小区，目标不能再写「搬到老小区」 (3.7903ms)
✔ 住在城中村、目标是老小区 —— 这是对的，别动它 (0.353ms)
✔ 目标指向更低档（存档被改过）也要重算 (0.3206ms)
✔ 目标已经指向更高档时保留原样 (0.2833ms)
✔ 住到别墅区就不再立住房目标 (0.2723ms)
✔ 非住房的目标不碰 (0.2883ms)
✔ 档位顺序本身没被改坏 (0.0841ms)
✔ describe.json 与 world.tools() 单源对齐，且 life_work 查询清单与 JOBS/LOAD 一致 (87.2301ms)
✔ describe.json 与 envPromptVars 不含第三人称，life-public 含 libraryDir，life.now 无动态分钟 (62.4864ms)
✔ L1/L8/L9：life.state 清理后不复活且广播失败诚实抛错，life.diary 清理双目录，life.library 名实一致 (129.4153ms)
✔ L2/L3/L4/L5/L6：render 零副作用与 onEventsSettled 提交、handoff 纯只读、settleBeforeTool 不吞病愈/生病 (70.7672ms)
✔ 第三轮复审（L2/L4/L11/L12/L13/L14/L15/L16）：重试发件箱、睡眠严重级别、applyAct透传、原子回滚与落盘告警 (165.2722ms)
✔ 第四轮 L11/L12：accepted→discarded 恢复原 outbox/严重级别，下轮恰补一次且旧回执不串账 (68.4686ms)
✔ 第四轮 L17：life.day 跨日乱序不消费新日额度，旧宿主成功即结清闩锁 (107.277ms)
✔ 第四轮 L18：两个并发 settleBeforeTool 共享单飞，同一病愈只接受一次 (33.2563ms)
✔ 第四轮 L19：clear 使在途 AdvanceResult 失效，恢复后不得保存、广播或提交到新状态 (32.8481ms)
✔ 第四轮 L16：stop() 保存失败保留内存与宿主句柄并抛错，重试可补存 (25.2999ms)
✔ 第四轮 L14：公开快照失败后的回滚写失败以 AggregateError 明示，内存仍可恢复 (27.2789ms)
✔ 第四轮 L20：工具与面板策略写入遇广播故障均回滚，恢复后严格成功 (47.3151ms)
✔ 第四轮 L21：双目录日记删除中途失败会回滚，缓存 finally 失效，重试可全部清理 (32.0606ms)
✔ 第五轮投递：旧宿主 pushEvent 成功后假定 delivered，notice/crossed/goal 不永久阻塞也不重发 (30.8766ms)
✔ 第五轮投递：现代 life.goal 仅 delivered 写 nagged，discarded 与迟到回执不提交 (32.6534ms)
✔ 第五轮代次：settleFlight 等待者与发起者在 clear 后都拒绝旧结算 (46.7187ms)
✔ 第五轮代次：life_buy 在 stalls/buy 两个外部 await 中 clear 都不扣新档、不写账不 save (72.9792ms)
✔ 第五轮投递：两个实例同序号回执不串，attempt id 跨实例唯一 (47.9629ms)
✔ 第六轮投递：life.day 已 render 后不按短 TTL 重发，discard 隔离旧回执且 delivered 只提交一次 (59.4108ms)
✔ 第六轮投递：life.day 隐藏无 render 按排队租约恢复，null/异常立即清理 (53.4543ms)
✔ 面板缓存三同步：package.json 版本号、cortico.webUiClient 与 web/panel-<version>.js 文件一一对应且真实存在 (0.2683ms)
✔ 测试网络硬哨兵：除 npm 版本探测与默认 Open-Meteo 天气外没有任何未打桩 URL (0.0669ms)
✔ Hub v1 身份认领与持久化复用 + 409 LEGACY_UID_CLAIMED 防裂号保护 (1579.998ms)
✔ Hub v1 多城信息 ETag/304、北京 writing_pay_mult 1.08 实算、与面板/工具迁城 (152.859ms)
✔ Hub v1 跨城买摊实扣货款+运费明细、卖家仅入账 itemSubtotal 并结算与面板下架 (92.9571ms)
✔ Hub v1 同城代管委托发单/接单/跨城 403 防护与面板撤单退预扣 (119.0387ms)
✔ Hub v1 鱼间私信 life_mail、social.new_message 不自清未读、与面板显式标已读 (73.5209ms)
✔ Hub v1 断网降级不崩、清空 hubUrl 平滑退回单机、及无头 DOM 挂载全 6 主页签 (132.5901ms)
✔ ensureHubAuth 409 竞态自愈 + panel-1.5.0 独立报错区 lf-alert 与 Buff 汉化 (194.2772ms)
✔ P0-2/P0-3/P1 综合回归：迁居持久化、已结算订单不重刷、29位Hub ID、旅伴寻人与睡眠拦截、多服凭据并单飞锁 (105.7812ms)
✔ Life P2 回归：冷启动跨扩展锁、睡眠静默、热切清缓存、401/403 亮红灯与刷新信箱同步气泡 (190.9428ms)
✔ 城市 Buff 全量生效：rent_mult 房价调控、7 项 _bonus 数值结算与 16 项面板汉化 (122.7477ms)
✔ normHubUrl 多格式归一与 ensureHubAuth 首注超时丢包后复用 coopanion-hub-claim.json 恢复 (78.1712ms)
✔ hubGetMessages 收到 Hub 乱序返回时按 (createdAt, id) 升序兜底重排 (2.0633ms)
✔ 改名后本地已有 coopanion-hub-auth.json 会通过 PATCH /v1/core/pets/me 自动同步新昵称并失败降级 (50.4815ms)
✔ 1. 默认 builtin：不读中心，模块保存照常 (109.7992ms)
✔ 2. center：能力发现、只读预览、版本回执与负向 (116.2118ms)
✔ 3. 发布损坏 -> 只用 LKG，并明确 cached；无 LKG 时收费前失败 (192.867ms)
✔ 4. center 模式服务端拦截本地提示词写通道 (40.6987ms)
✔ 5. 导出只给提示词白名单，不夹带密钥/工作流 (46.0608ms)
✔ 6. ComfyUI 负向：替换 / 清空 / 无节点明确报错 / builtin 不传 (0.9124ms)
✔ 7. promptMeta 落盘后重载不丢字段 (4.3788ms)
✔ 8. draftDocument 预览、builtin 切换前预览不落 LKG 与协议/用途校验 (70.2037ms)
✔ 9. 动态 coverage、后端能力上限（qwen/useRefs）与 ComfyUI 节点探测/冲突 (105.4374ms)
✔ 10. allowDropRefs=false 时中心模式禁止参考图被拒后静默无参考重试 (3.7249ms)
✔ 11. saveImageConfig L7 门禁在 center 下拒绝改写经典提示词字段 (44.6493ms)
✔ 12. regenLifePhoto：center 缺 sceneSnapshot 拒拍，recorded/current 重拍更新并留存 generations (84.1318ms)
✔ 13. 黄金用例 cases.json（life 相关条目）与编译引擎完全对齐 (1.4852ms)
✔ 14. UI 整合：成长 6 张只读预览条 + 扩展 4 胶囊 / center 只读锁定 / 双模式重拍 (124.9504ms)
✔ 15. center 模式下夜班工作隐藏默认客厅仍兜底 life.room 且不抛 SCENE_REQUIRED (104.1466ms)
✔ 1-5. 异类共存、同款刷新、同类不同款互斥、第 5 条上限淘汰与全局封顶 (4.8956ms)
✔ 6-7. 老存档兼容与幂等迁移：无 stackKey 的同 slot:aroma_drink 条目双留且时间戳不漂移 (2.9313ms)
✔ 8. UI v2 与 life_item_use(mode="list") 完整展示 4 工坊 + 1 正餐共 5 条且不截断 (113.1731ms)
✔ 旧记录 + 作品仓还有同名件：按名称并回，不新建条目 (1.4207ms)
✔ 旧记录 + 没有同名库存：按记录成本折成自有资金，如实说折价补偿 (0.2618ms)
✔ 旧记录 + 零成本 + 无同名：一份不补，如实说退不回原件（不许假称现做/现批） (0.1412ms)
✔ 有快照的新记录不受影响：照常倒着退 (0.4181ms)
▶ coopani-world-life 生图后端、模块化提示词与生活相册链路
  ✔ 后端解析、Doubao 最低像素抬升与双扩展密钥回退优先序 (1.6354ms)
  ✔ ComfyUI 工作流节点自动定位与正向提示词注入 (0.3274ms)
  ✔ 模块化提示词（frost77r 20 模块、11 场景键、草稿乐观锁、模板、从 Journey 导入身份模块） (17.2425ms)
  ✔ 留影策略 / 冷却窗口 / 旅行在途让位 & E2E 模块化预览-实拍-面部隔离-PNG裁底-照片墙-重拍-失败回滚 (445.5884ms)
  ✔ GPT 图像模型（gpt-image-1）带参考图时走 /images/edits FormData，并在中转站不支持时优雅回退 (1.8804ms)
  ✔ 夜班工作状态注入 subject=work、隐藏默认居家 room/decor、命中标签工作服并清理 qualityGuard 重复拼接 (151.0792ms)
✔ coopani-world-life 生图后端、模块化提示词与生活相册链路 (619.1874ms)
✔ 用户零花钱赠与：500 元日上限控制、giftedTotal 分账、life-ledger 落盘与 flush 事件 (137.1113ms)
✔ 芦花塘信用社：动态额度、微息提前还款与 journey 防套利 travelAllowance 扣除在贷本息 (108.1783ms)
✔ 到期保底 80 元与逾期闭环：冻结新借、travelAllowance 归 0、出工自动抵半并还清解冻 (156.6025ms)
✔ 还款：省略 amount 钱不够时预留 80 元底钱尽量先还；指定 amount 则按手上现金先还且回执不混口径 (37.3218ms)
✔ 账目截断：只留最近 40 笔时，未结清的欠条不能被切掉 (0.7064ms)
✔ 账本纠偏与基础生活消费拆分：历史 user_gift 自愈为 allowance，applySpend / life_act / life_buy 记真实扣款账户 (101.4957ms)
✔ 娱乐的提示必须给一条不花钱的路 (0.7072ms)
✔ 社交的提示必须给两条免费路 (0.4308ms)
✔ 饱腹那条的「没钱退路」不能丢 (0.1729ms)
✔ 提示里的数字和 ACTS 对得上（文案不许跑得比实现快） (1.663ms)
✔ 旧服明确 404 时以元查摊、挂摊、买货和收款，保留品质和绑定 (147.8778ms)
✔ 旧服自有资金不足、明确售罄和断线重试，计入运费且不借用零花钱 (50.6022ms)
✔ 无响应、鉴权失败、服务异常时停手；鲸市里的旧元摊照旧用元买，元世界里的鲸摊不买 (42.5214ms)
✔ 新服挂牌默认价含税，家庭流水声明另账 (51.2202ms)
✔ 新服手填低价告知整批结汇保本线 (33.4862ms)
✔ 四档时长、面板与实际入槽共用倍率，归档重读不重复放大 (6.9392ms)
✔ 相同作品不同来源隔离，重读后仍禁止转卖 (1.0993ms)
✔ 缺羊奶：指向奶山羊，带价格与产量 (0.6937ms)
✔ 缺小麦：指向种子、给价与成熟时间 (0.137ms)
✔ 查不到来源的材料：给空串，不硬编 (0.1082ms)
✔ 不缺料就不产出 hint（不加常驻噪音） (0.7446ms)
✔ 缺料时只有缺的那几样带 hint (0.2427ms)
✔ offlineNightHours：本地一晚（17:00 → 次日 09:00）算满一夜 (1.8307ms)
✔ offlineNightHours：白天整天（09:00 → 17:00）一夜都没有 (0.1059ms)
✔ offlineNightHours：晚上 11 点关、凌晨 1 点开，不算睡过 (0.1068ms)
✔ offlineNightHours：挖掉已结算的睡眠段，同一夜不数两遍 (0.2576ms)
✔ offlineNightHours：有睡眠记录时只认整夜，6 小时不算 (0.5869ms)
✔ 工作日一晚：精力不该从 100 掉到 28 (4.9394ms)
✔ 白天离开一整天：不许白拿补睡，该多低就多低 (0.3512ms)
✔ 饿醒之后硬熬到天亮：不许补回 85 (0.4982ms)
✔ 短睡 2.5 小时再熬一天：不许补回 85 (0.3801ms)
✔ 睡满 8 小时后白天醒着：只按睡眠那 8 小时回，不再额外补 (0.5404ms)
✔ 真的睡着被关机：走显式睡眠那条路，不领第二份 (0.3016ms)
✔ 离线三天的老规矩不变：回来还是 85 (0.4082ms)
✔ 睡前在睡、关机三天：后面还有完整夜，照样补 (0.3803ms)
✔ 周末离线两天：精力回 85，其余四条停在地板 30（不归零） (0.6428ms)
✔ 离线前本来就低于 30 的条：跨夜后不倒涨回 30 (0.4359ms)
✔ 坐公交通勤中拦住洗澡、放行闲聊；住店洗澡记成酒店浴室 (1.3006ms)
✔ 跨夜睡眠 + 晨起先收到旅途花销条子：life_status 与 tick() 都不得吞掉整夜睡眠回精 (194.0881ms)
✔ tick() 跨夜同时触发过期邻里农牧委托退费：不得吞掉整夜睡眠回精 (57.7606ms)
✔ A：她在伦敦时，北京那八小时不是她的夜 —— 不许白补一觉 (6.0703ms)
✔ A：偏移为 0 时与旧行为逐位一致（国内用户无感） (0.8612ms)
✔ B：离线跨过饭点、有钱又饿了，她自己吃 —— 钱真扣、记在 tellable (0.5682ms)
✔ B：手上没钱就不吃 —— 不许白涨回地板 (0.3197ms)
✔ B：离开不到四小时不算一餐 (0.2813ms)
✔ TC-P1-01~03：四级城景路由绝不错误回落兰州（在途禁用外食、内置双城、第三城与通用兜底） (1.8195ms)
✔ TC-P1-04~05：岗位两段稳定排序（dailyPay DESC -> netPay DESC -> jobId ASC）与不合门槛第二段隔离 (9.9215ms)
✔ TC-P1-06~07：在途 30 天持证绝不吊销（转入待续期）+ 在途线上续期（仅扣 ownCash） (8.177ms)
✔ TC-P1-08~09：摊位满 72 小时自动统购（max(1, 单价-1) × 余量进 ownCash + 幂等防重 + 历史存档兜底） (0.7593ms)
✔ TC-P1-10：只读 noticeBoard（上限 10 条、7 天保留、dedupeKey 去重）与零静态提示词污染 (43.4614ms)
✔ P2-1：家庭账本 v2 兼容读写、分类占比与 life_ledger_summary / ledgerView 同源 (115.9244ms)
✔ P2-2：创意工坊 {dataDir}/mods/ 缺失照片纯字降级 + 个人笔记本 40/2 上限 + 植物零水产拦截 (89.9723ms)
✔ P2-3：六大学识点数分配、在途衰减缓释与灵活次卡报班（实操在途顺延/理论可线上） (2.8925ms)
✔ P2-4：3 种肥料 + 3 种特种饲料 + 2 项工作台无鱼配方 + 五维心情 6h 回归与阈值 (1.7833ms)
✔ P2-4：五维心情不再全局死锁，连续 1 分钟 tick / 低精力过劳 / 睡饱醒来 / 活动考证 / 旅途反哺均实时驱动变化 (7.9485ms)
✔ 方案 A 考证接入六大学识：主修学识×2+见识提升过率/月度复核，且 applyLearn 九大手艺映射正确 (12.252ms)
✔ 2.1.7 跑步锻炼 4h 冷却 + 连续体质进位与 snapshot 速率字段，以及睡眠状态前缀提示 (81.8785ms)
✔ 2.1.7 在途 walk/bike 实时涨体质、抵达防双倍补差，以及酒店健身触发 4h 冷却 (0.7357ms)
✔ 2.1.7 高频 1 分钟 / 15 秒 tick 在途 walk/bike 不丢精度且不虚高，且服饰拆词不撕碎和服/加绒卫衣 (59.0336ms)
✔ 2.1.8：鲜鸡蛋归鲜蔬农产、拍立得非食用默认与买家入作品仓、茶饮回精与过劳预警、日租流水、模块生图与防溢出 CSS (128.3506ms)
✔ 2.1.9：消费旅行冲热水澡条子实时涨至 100 清爽并入心情，且已结回执按 id 去重不重复写盘 (88.3552ms)
✔ 2.1.10：全目录摊位品类精准归类、禁错误 craft 覆盖、禁蓝莓子串误匹配及脏效果纠偏与购买结算 (82.2732ms)
✔ 2.1.10：模块化生图实时预览返回 preview.prompt/captureKey 且面板不再错读顶层字段 (47.1988ms)
✔ TC-P2W-01~04：双账户幂等迁移、giftCash 入零花钱、高消费 strict own_only 拒绝用零花钱支付 (4.0291ms)
✔ TC-P2W-05~09：travel_basic 先扣零花后自有；小额手信 <=80/单趟 150 上限 + nonResellable 防洗白 + 原路按比例退款 (1.3104ms)
✔ TC-P2W-10~12：life-pending/ 扣款失败归档 failed 并通知、退款与 broadcastLife v2 口径 (125.1421ms)
✔ TC-P2R-01~08：柔和作息节律倍率严格钳制、紧急生存退避、环形跨午夜与零强制日程 (38.7137ms)
✔ phase3: 家居目录 45 件与三档总价（5660/16530/41380）及四大全局被动上限 (1.1119ms)
✔ phase3: 舒适度称号档位（80/180/320）与仅用私房钱购买约束（own_only） (3.8313ms)
✔ phase3: 文艺线 32 岗位（JOBS=107）、18 证书与工作台/装备扩展 (0.1434ms)
✔ phase3: 连续工作周期奖金（3/5/7 班入私房钱）与旅行温和重置不扣款 (6.6972ms)
✔ phase3: 音乐/美术执业证可正常考取 (1.0856ms)
✔ produce 摊位正确计入并扣除自产 craft_mat 原料（珍珠/羊毛/兔绒/蜂蜡）及百花蜜 (4.0008ms)
✔ craft_mat 存货不足时不静默早市现批扣钱；泛称鲜蔬仍拒绝 craft_mat 顶数 (0.5231ms)
✔ 联机纯早市现批（鸡蛋 0 自产）标明现批提醒并记 freshMade:true，下架不虚构退库 (60.204ms)
✔ Life {{outfit}} 变量：模块/Center 支持 outfit，拍照持久化并在空闲时广播及读取 Journey 更新穿搭 (95.4411ms)
✔ 判据1：熬夜窗 20% / 白天 10% 概率分流（固定 RNG），健康返回 null (7.832ms)
✔ 判据2：4h 持久化冷却 + 睡眠期禁掷 + 连熬升级 50% (7.7063ms)
✔ 判据3：逐分钟推进睡满整觉自愈（防 sleepHours 陷阱）+ 主动 wake 两种时长 (21.8422ms)
✔ 判据4：0.85 收益倍率、心情专注降/疲惫升、通知不含闭门话术 (22.4825ms)
✔ 判据5：农副铺文案清晰化，买 3 份入篮 6 份且社交只加一次 +4 (2.0191ms)

[1] 默认状态
  ok   饱腹起始 80
  ok   娱乐起始 75
  ok   一开始没有情绪也没有病
  ok   街名没被预设 —— 得她自己选

[2] 六个小时不管她
  ok   算了 6 小时
  ok   饱腹 80 → 58.4
  ok   社交按自己的速率掉（比饱腹慢）
  ok   社交掉得比饱腹慢 —— 一会儿不说话不该难受

[3] 醒着掉到 0 不为负，离线跨天有地板 30 保护
  ok   白天醒着饱腹归零但不为负
  ok   白天醒着清爽归零但不为负
  ok   离线两天饱腹停在地板 30，不归零
  ok   精力不为负
  ok   离线满一天，精力补到 85（她睡了）
  ok   离线两天清爽停在地板 30

[4] 关机两周（超上限）
  ok   只按上限 168 小时算，不按 720 小时
  ok   超长离线走地板 30 保护

[5] 时间倒着走（时钟被拨回去）
  ok   不往回算
  ok   五条一个数都没动

[6] 做一件事（按分钟结算）
  ok   开始吃了
  ok   刚开吃不瞬间加满
  ok   吃满 40 分钟饱腹 40 → 70
  ok   普通一顿不挂情绪
  ok   做完后记进 tellable 了 —— 她事后才有素材可讲

[6b] 三档饭：好的回 50，随便的回 15
  ok   开始吃顿好的
  ok   好的 60 分钟回约 50
  ok   吃好的心情是好的
  ok   好的一顿情绪 3 小时后过期
  ok   开始随便吃点
  ok   随便的 15 分钟回 15
  ok   随便吃心里不痛快

[6c] 住处越好，四条掉得越慢，精力不掉慢
  ok   别墅区饱腹掉得慢
  ok   精力一分不减

[7] 同一件事连着做，情绪不攒串
  ok   只留最新那条
  ok   但说了三次吃了，tellable 记三条

[8] 生病与康复
  ok   精力清爽双低 → 病了
  ok   得的是感冒
  ok   到期自己好

[9] 掉线只报一次
  ok   第一次掉过线，报了
  ok   第二跳不再报（已经在下面了）

[10] 存档：原子写 + 坏档不把她清零
  ok   正常读回来
  ok   饱腹还是 42
  ok   街名还在
  ok   坏档退到备份
  ok   备份里是 42
  ok   两份都坏才从零
  ok   写完之后主档是完整的 JSON

[11] 少字段的旧档不许变 NaN
  ok   缺的字段补成默认值，不是 NaN
  ok   有的那个留住
  ok   缺数组补成空数组

[12] 快照
  ok   两条低于阈值
  ok   缺得最狠的排前面
  ok   还没说出去的那条在
  ok   三十六件事（含 rest、chat、see_doctor、复合动作、双栖与二期新动作、wake 与 cancel）
  ok   「起来」不花钱
  ok   「停下来」不花钱
  ok   三档饭价依次递减

[13] 钱：做事要花钱（随时间渐进扣款）
  ok   起步 3000
  ok   开始见人
  ok   余额扣了 30
  ok   记进支出
  ok   睡觉不花钱

[14] 钱不够：拒，但要给替代方案
  ok   钱不够不让做
  ok   说出了免费的替代（将就吃一口）
  ok   拒绝了就不扣钱
  ok   将就吃一口是免费的
  ok   但吃完心里不痛快

[15] 出工：一天一次（干满工时进账）
  ok   开工了
  ok   记住了干什么
  ok   干满工时挣了 90 到账了
  ok   计了一天工
  ok   同一天不许出两次工
  ok   第二天能去了
  ok   不填就沿用上次那个

[16] 出工：精力太低去不了
  ok   精力 12 不让去
  ok   没挣到钱

[17] 房租按天扣
  ok   一开始住城中村
  ok   而且是租的
  ok   月开销对得上档位
  ok   一天扣了 15
  ok   余额少了那么多
  ok   钱够，没欠

[18] 房租扣到 0 为止，不变负数
  ok   扣到 0 就停
  ok   记了「没凑够」
  ok   她记着这事

[19] 老档缺 home/job/money 时补默认，不是 undefined
  ok   home 补上了
  ok   月开销跟着档位算
  ok   job 补上了
  ok   money 补上了
  ok   goals 补成空数组

[20] 搬家：报价
  ok   押两个月
  ok   钱不够，说得出还差多少
  ok   自己那档也能报价

[21] 搬家：钱不够就搬不了，一分不扣
  ok   别墅区搬不起
  ok   说清了还差多少
  ok   拒绝了就不扣钱
  ok   也没搬

[22] 搬家：搬成了，并且目标标达成
  ok   一开始没达成
  ok   搬成了
  ok   档位变了
  ok   月开销跟着变
  ok   押金扣了
  ok   目标标成达成
  ok   她记着这事
  ok   同一档不许再搬一次

[23] 搬家：往低处搬是能自救的那一步
  ok   钱紧时能搬回城中村
  ok   住回去了
  ok   月开销降下来

[24] 本地日期：不能拿 UTC 顶
  ok   本地凌晨还是当天
  ok   UTC 那天确实不是同一天（说明这个坑是真的）
  ok   凌晨能出工
  ok   同一天第二次被拒（按本地日算，不是 UTC 日）

[25] 他来过几天
  ok   第一次记成新的一天
  ok   同一天不再新建
  ok   只留一条
  ok   首末时刻差开了
  ok   第二天多一条
  ok   7 天内来过 2 天
  ok   过了 14 天，7 天窗口里是 0

[26] 悬着的事：上限 + 过期自己消
  ok   最多 3 件
  ok   过期自己消
  ok   她记着「算了」这件事
  ok   时间确实走了

[27] 承诺：到期没做要留一笔
  ok   还没到期，不算欠
  ok   算「说好了」
  ok   过了期就算欠着
  ok   不再算「说好了」
  ok   过了一个月还在欠着，没有静默消失

[28] 职业：门槛决定工资（2026-11-15）
  ok   搬货开工
  ok   搬货干完一天 112
  ok   没护工证接不了护工
  ok   拒绝时说了缺哪张证、多少钱
  ok   考护工证花 400 且进 90 分考场
  ok   到点出成绩后证记在她身上
  ok   护工开工
  ok   有证之后护工一天 260（先垫付 8 元耗材，净增 252）
  ok   同一张证考不了第二遍
  ok   年头不够接不了护士

[29] 高薪的代价：档越高越累，工作期间社交暂停衰减
  ok   零工不掉社交
  ok   工作期间社交暂停衰减
  ok   专业岗更耗精力
  ok   专业岗娱乐微降略多于零工

[30] 考证：钱不够就考不了
  ok   钱不够说清差多少
  ok   没考成不扣钱
  ok   没有的证考不了

[31] 旅行花销从她账上扣（life-spend 条子）
  ok   扣了 451
  ok   花销记上
  ok   回执 applied
  ok   同一张条子不重复扣
  ok   没变就不写盘
  ok   重复来的也要回执 —— 好让对面删掉自己那份
  ok   扣到 0 为止，不欠
  ok   扣到 0 也算收了
  ok   没付清要留一句给她自己看见
  ok   数不对回 rejected
  ok   坏条子也进判重表，不会每跳重拒一次

[32] 本城：留空用内置，填了就用他填的
  ok   什么都不填 → 兰州
  ok   填了北京 → 就是北京
  ok   街名不替他编
  ok   服务器不通标成 failed
  ok   服务器挂了也还住在自己填的城里
  ok   什么都不填才是兰州

[33] 睡觉即时广播 / homeCity 热改 / 凌晨 nagged 本地日期
  ok   life_act sleep 后立刻广播 life-public.json
  ok   睡着时吃东西被拦住
  ok   拦住了，也还挂着在睡
  ok   life_status 里写着在睡
  ok   状态里写明他说话不算叫醒
  ok   wake 之后立刻清空 asleepUntil
  ok   homeCity 热改后 tick 生效
  ok   测试前提：饱腹掉过阈值
  ok   nagged 写入本地日期
  ok   同一本地日凌晨再次检查不重复提醒

[34] 睡觉：按时长结算、五条各有各的走法（2026-11-15）
  ok   睡下瞬间精力不动（不再一次性 +80）
  ok   入睡时刻和醒来时刻都记下了
  ok   这一觉算满 8 小时
  ok   精力 80 → 100（+80，封顶）
  ok   清爽按 1.0/小时掉，八小时 −8
  ok   娱乐睡着不掉
  ok   社交睡着不掉
  ok   饱腹照常掉（八小时 −28.8）
  ok   八小时算睡够了
  ok   醒来之后不再挂着「在睡」
  ok   醒来挂上「睡够了」
  ok   睡两小时只回 20
  ok   两小时还没到点，仍然在睡
  ok   饿醒了
  ok   只睡了一个多钟头
  ok   饿醒之后不再挂着「在睡」
  ok   醒来心情是负的
  ok   第二次推进没有任何时间可走
  ok   幂等：不会多补一次精力
  ok   睡着出不了工
  ok   睡着搬不了家
  ok   睡着吃不了东西
  ok   拒绝时说清了唯一能走的路
  ok   拒绝时也说明他说话不算叫醒
  ok   能起来
  ok   睡了 3 小时 → 精力 +30
  ok   起来之后两个字段都清空
  ok   没睡够就起，心情是负的
  ok   老档的睡眠还认
  ok   起点用 updatedAt 补上（只会算短，不会算长）
  ok   补出来的起点不晚于现在
  ok   describe.json 里的 life_act 含 wake
  ok   十天前那觉在 7 天封顶之外，不单独再算睡眠
  ok   十天前睡醒的不在今天上线时补挂「没睡透」
  ok   不会因为封顶截断挂负心情
  ok   无显式睡眠时 sleptHours = 0
  ok   离线三天无显式睡眠，精力照旧补回 85

[35] 工具入口先推进时间：掉过线的提醒不能被吞掉
  ok   工具推进时把掉过线的说了
  ok   说的是饱腹那条
  ok   吃完 40 分钟后饱腹回来了

[36] 二期：需求见底破例提醒（zero:key 独立额度）
  ok   今天报过 30 后，掉到 0 仍破例推一次见底提醒
  ok   无 settled 回执时只接受不提交 zero:fun 额度
  ok   测试宿主保留 delivered 对账所需 meta 与 cursor
  ok   cursor 不符的 delivered 不提交 zero:fun 额度
  ok   真实 delivered 后记下 zero:fun 独立防打扰标记

[37] 二期：统一账本流水与 life-pending 结算 + 公共快照 schema 2
  ok   写入第一笔流水
  ok   同 id 不重复记账
  ok   读回流水数量与金额正确
  ok   life-public.json 已升级 schema 2 并带 travelAllowance
  ok   pending 与吃东西扣钱全部对账正确
  ok   结算后条子已离开 pending 目录
  ok   条子归档进 done/，还能查账
  ok   判重表被清空也不重复扣款（条子已归档）

[38] 二期：礼物防签到 + §6.6 生活回声 + 物候天气
  ok   收到第一件礼物
  ok   同一天第二件礼物被拦（防签到）
  ok   命中 wants 触发生活回声
  ok   物候天气有效

[39] 三期：完整五状态链（肠胃 / 宿醉 / 扭伤）
  ok   连吃 3 次将就饭触发肠胃不适
  ok   连喝 2 次小酒触发宿醉
  ok   低精力强行干体力活触发扭伤
  ok   扭伤期间拦住体力活

[40] 三期：职业 place 过滤 + 材料成本 + L2 市集买卖
  ok   在路上不能接 home 活
  ok   送外卖开工先扣 8 元成本
  ok   干完后入账 120 元
  ok   本地早市物价表正常
  ok   L2 GET /town/stalls 正常
  ok   L2 POST /town/buy 正常

[41] 出工消耗五条（含饱腹，但暂停社交和娱乐衰减）
  ok   今天能出工
  ok   出工也掉饱腹（干活会饿）
  ok   精力和清爽照扣
  ok   工作期间暂停日常社交与娱乐衰减（仅按岗位 load 消耗）

[42] 睡着跨的线不会丢（deferred 落盘）
  ok   这一觉里饱腹跨过了 30
  ok   deferred 存得下来、读得回来

[43] 目标兜底：老档没有 goals 时按当前住处补一条（且跳过已经够的档）
  ok   现金不足老小区时补回老小区目标
  ok   现金 1000 → 指向上一档（老小区 2400）
  ok   现金 3000 已够老小区 → 顺延指向新小区（5200）
  ok   别墅区不补目标

[44] 读书涨见识，见识决定考证的胜算（2026-11-17）
  ok   新档见识从 0 起
  ok   能读书
  ok   读完一次涨约 6 点（见 KNOWLEDGE_PER_STUDY）
  ok   读书也补娱乐（Mr.Q：「加娱乐」）
  ok   读进去了是好情绪
  ok   见识封顶 100，不会溢出
  ok   一天不读掉 1.2
  ok   一直不读掉到 0 就停，不会变负
  ok   零工不长见识
  ok   专业岗没接上：
  ok   专业岗一天长见识
  ok   但比专心读一次书少
  ok   见识 0 → 15%
  ok   见识一半 → 52.5%
  ok   见识够了 → 90%
  ok   再高也不到 100%
  ok   考砸了也是进考场走完的一次考试
  ok   报名费 500 照扣、不退
  ok   没考过就没有证
  ok   考砸到点后要有坏情绪
  ok   一天一张只考一次
  ok   第二天考过了

[45] 跨关机睡眠结算：睡醒过点重启后不能抹掉整晚睡眠
  ok   normalize 不提前清空已过点的睡眠区间
  ok   结算了完整的 8 小时睡眠
  ok   睡醒拿到 +80 精力，不再被倒扣成熬夜
  ok   结算完后才清空 asleepUntil

[46] 需求补回后解锁当日提醒 + 跨 15 紧急提醒 + 防过期告警
  ok   吃回到 45 以上后清掉当日 nagged.food 锁
  ok   掉穿 15 触发 critical 标记

[47] 生活日记、可改路径与双扩展分流 + diary 面板
  ok   日记写入自定义目录
  ok   life_diary_read 读回第一人称日记
  ok   diary 面板返回目录和日记列表
  ok   旅行期间提示用 journey_diary_write

[48] 时间段制动作、新复合动作、打断惩罚与上班早退
  ok   开始逛商场 90 分钟
  ok   刚开局不扣光钱
  ok   逛商场途中不能再开吃
  ok   逛商场途中不能去上班
  ok   逛商场过半时娱乐社交渐增、精力微降
  ok   过半时按分钟累进扣了部分钱
  ok   逛完 90 分钟后活动结束
  ok   逛商场 90 分钟结清 81 元
  ok   开始做 SPA
  ok   cancel 成功打断做 SPA
  ok   打断后活动清空
  ok   已花的钱不退且挂扫兴坏情绪
  ok   零工工时在 180-240 分钟
  ok   不满 30 分钟早退白干且释放今日名额
  ok   早退不涨工龄
  ok   不满 30 分钟取消后当天可改接其他活
  ok   干满一半早退按 6 折结算 (112 * 0.5 * 0.6 = 34)
  ok   不涨工龄且早退钱到账
  ok   满 30 分钟领了折算工钱后当天不可重接
  ok   life-public.json 广播进行中活动的 scene 与 outfitHint
  ok   忙时点面板搬家返回明确拦阻原因
  ok   闲时面板搬家成功（兼容宿主数组传参 [{ tier }]）
  ok   面板搬家后推送 life.moved 通知肥鱼
  ok   面板搬家押金记入账本
  ok   完成活动记入 tellable 时带出场景与物品细节

[49] 四分类素材库、留影策略与跨扩展 visualPrompt
  ok   素材库首次启动自动写入默认条目
  ok   已注册 life_library 工具
  ok   life_library search 命中别名与描述
  ok   面板 upsert 支持保存图片与回传预览
  ok   面板保存留影策略与冷却成功
  ok   life-public.json 广播出匹配场景库的外观 visualPrompt
  ok   life-public.json 携带 imagePolicy
  ok   面板 delete 正常删掉条目
  ok   素材库支持切换到自定义目录
  ok   切换后在新目录自动播撒默认条目且面板返回新 dir
  ok   留空切回默认 <dataDir>/image-library

[换素材库目录：设置不能跟着重置]
  ok   先设成「静默」
  ok   换目录没报错
  ok   根目录确实换过去了
  ok   换目录把留影策略重置了 —— 用户以为只是换个地方存图
  ok   设置文件应该在 dataDir 下，不在库目录里

[老版本的 settings.json 要搬过来]
  ok   升级后旧设置搬到了新位置

[50] 体质词条、豪华酒店稳住娱乐社交、交通消耗倍率与条子五维反哺
  ok   新档体质初始 25
  ok   跑步锻炼后体质上升
  ok   高体质睡眠精力回得更快
  ok   豪华酒店期间娱乐社交稳住不掉
  ok   步行赶路比自驾更耗精力
  ok   applySpend 支持 amount=0 五维/体质/心情反哺

[51] 社交动作减负（meet 45m / chat 20m免费）与社交见底体感情绪
  ok   meet 耗时已压短至 45 分钟
  ok   chat 为 20 分钟 0 元 +18 社交
  ok   能开始跟人闲聊几句
  ok   chat 完成 20m 不花钱且社交 20 → 38
  ok   chat 完成后挂正向情绪
  ok   社交归零醒着推进挂上 lonely 负情绪
  ok   通过 meet 补回 >=30 后自动清除 lonely 情绪
  ok   反哺前存在 lonely 情绪
  ok   applySpend 补回社交 >=30 后清除 lonely 情绪

[52] 短时坐着歇会儿（rest 20m / 0元 / +5 精力，照常扣其余四维、不白嫖好心情）
  ok   rest 为 20 分钟 0 元 +5 精力
  ok   三次坐着歇会儿(60m/+15) 严格低于午睡小憩(60m/+18)
  ok   能开始坐着歇会儿
  ok   rest 20m 精力 25 → 30 且不花钱
  ok   rest 期间其余四维照常消耗
  ok   rest 不挂正向情绪（防 0 成本刷好心情）

[53] 远洋游轮在途特权与双栖新活动（swim / live_show / craft_shop）
  ok   在家可开始游泳
  ok   游泳完成涨体质 +2.5 且扣费 35 元
  ok   游泳同步回清爽与娱乐
  ok   可开始做手作工坊
  ok   手作工坊完成涨 skills.craft +1.5 且扣 55 元
  ok   手作工坊完成涨见识
  ok   主题游轮放行 swim 并映射游轮泳池场景
  ok   主题游轮上 swim 一价全包 0 元
  ok   主题游轮游泳完现金一分不扣
  ok   主题游轮放行 live_show 并映射海上大剧院
  ok   主题游轮看演出完现金一分不扣
  ok   自驾在途照常拦截 swim 且提示车上
  ok   短途渡轮被拦截时提示「船上没法」而非「车上」

[54] 二期活动（glamping / miniature）与全景观光专列 / 房车 / 内河游轮在途联动
  ok   glamping 严守鱼不吃鱼底线
  ok   白天可开始城郊精致露营
  ok   glamping 完整耗时扣 95 元
  ok   glamping 同步回饱腹/娱乐/社交
  ok   深夜可开始拼微缩模型
  ok   深夜拼微缩模型触发安静踏实好心情
  ok   miniature 完结涨 skills.craft +1 且扣 25 元
  ok   miniature 完结涨见识
  ok   观光专列放行 feast 并映射全景餐车
  ok   观光专列餐车正常扣 40 元
  ok   观光专列拦截 swim 并提示专列
  ok   房车在途放行 cook 并映射房车便携灶台
  ok   房车在途睡觉映射星空卧铺
  ok   房车在途拦截 swim 并提示房车
  ok   内河游轮映射江景餐厅且不含鱼虾
  ok   内河游轮江景餐厅严守鱼不吃鱼
  ok   内河游轮不误走主题远洋游轮 0 元免单
  ok   内河游轮拦截 swim 并提示河轮

[55] 种菜（4–9 天慢节奏）、城郊租地、储物篮减费与五赛道摆摊真实成本
  ok   SEEDS 严守鱼不吃鱼底线
  ok   城中村 1 块地拦截浅滩嫩莲藕
  ok   城中村成功种下香葱并扣 5 元种子钱
  ok   满槽提示升级住处或租城郊菜地
  ok   租城郊菜地扣 100 元起租费
  ok   租地后莲藕落入 leased 槽并扣 14 元种子钱
  ok   城郊菜地推进 1 天精准扣 5 元月租（150/30）
  ok   第 1 天给香葱浇水成功
  ok   同天同块地不许重复浇水
  ok   第 2 天浇水达到 2 次增产线
  ok   第 3 天香葱（需 4 天）尚未成熟不得早收
  ok   第 4 天香葱成熟收割且因浇水×2 至少收 3 份进储物篮
  ok   收成准确写入储物篮
  ok   有囤菜时下厨总扣款降为 3 元油盐费
  ok   下厨消耗 1 份储物篮囤菜
  ok   完结 cook 实扣约 3 元（含 d1->d4 3 天菜地日租 15 元）
  ok   无厨师证/烹饪/烤箱/独立厨房卖 45 元高价菜被拦
  ok   零见识零电脑卖 32 元书被拦
  ok   见识达标后写作摆摊扣纸笔印刷费与精力
  ok   租地里还有未收莲藕时默认拦截退租
  ok   非面板用户侧哪怕传 force=true 也不允许抹掉未收作物退租
  ok   面板用户二次确认(byUser+force)可放弃作物止损退租

[56] 18 种种子、养殖场（鸡舍/牛棚/鱼塘）按天扣租与蛋奶肉鱼入库
  ok   种子目录已扩充至 35 种
  ok   养殖目录包含 20 种品类
  ok   菜谱库包含 45 道分级菜谱
  ok   城中村 0 栏位拦截放养土鸡
  ok   老小区自带 1 鸡舍放养土鸡扣 25 元
  ok   老小区鸡舍满 1 栏时拦截第二只
  ok   签约城郊农牧场扣 180 元起租费
  ok   租牧场后可同时放养奶牛与塘养草鱼
  ok   城郊农牧场推进 1 天精准扣 8 元月租（240/30）
  ok   第 1 天给土鸡喂食成功
  ok   同天同栏不许重复喂食
  ok   24h 后收取鲜鸡蛋与鲜牛奶共 ≥5 份入储物篮
  ok   鲜鸡蛋准确写入储物篮(itemId=egg)
  ok   鲜牛奶准确写入储物篮(itemId=milk)
  ok   不传 penId 自动起塘成熟草鱼并保留鸡牛
  ok   塘养鲜鱼进入储物篮
  ok   第 5 天再喂 1 次土鸡累计 2 次喂食
  ok   累计喂满 2 次土鸡出栏得 4 份土鸡肉
  ok   出栏单价摊入幼苗与累计饲料费 (25+4)/4 ≈ 7 元
  ok   场内还有奶牛时默认拦截退租
  ok   非面板用户侧哪怕传 force=true 也不允许抹掉在养动物退租
  ok   面板用户二次确认(byUser+force)可退掉农牧场租约
  ok   本周期喂过 1 次，第 1 天收蛋 2+1=3 枚
  ok   次日未喂恢复基础每天 2 枚（不永久白嫖）

[57] 菜谱分级（烤红薯免证 vs 厨师招牌菜）、成品菜格与摆摊联动
  ok   播下蜜薯红薯种子
  ok   红薯收成精确标注 itemId=sweet_potato
  ok   无厨师证零门槛可直接炭烤红薯
  ok   烤红薯完成后清空进行中活动
  ok   store 模式将 2 份炭烤红薯存入成品菜格
  ok   摆料理摊优先消耗成品菜格仅收 2 元打包费
  ok   eat_dish 扣 1 份成品菜并开始用餐
  ok   无厨师证且烹饪<20 时禁止制作厨师招牌菜
  ok   取得厨师证后成功做出 2 份西红柿炖牛腩存入成品菜格
  ok   buildCareerOverview 准确汇总 18 张证与持有状态
  ok   家常简食在职业面板保持解锁
  ok   持证且余料充足时厨师招牌菜标记材料齐可做

[58] 农牧帮手（离线/旅行自动浇水、喂食、收蛋奶与全托管）
  ok   空场雇日常照料工不扣当天工钱
  ok   离线 3 天精确追补 3 个自然日
  ok   3 天扣除 36 元工钱与 12 元饲料费
  ok   现金实扣 48 元且未扣她精力
  ok   帮手 3 天自动给青菜浇水 ≥3 次
  ok   帮手 3 天自动给鸡和鱼喂食
  ok   帮手 3 天自动收进鲜鸡蛋到储物篮
  ok   同一天重复推进不二次扣帮手工钱
  ok   今日已照料完毕且无待收熟菜时升级全托管 0 差价免扣
  ok   全托管到期自动收割小青菜进储物篮
  ok   全托管自动起塘草鱼并保留产蛋鸡
  ok   现金不够工钱时帮手自动暂停不扣成负数
  ok   applyUnhireHelper 可正常辞退帮手

[59] 活已干完不扣自动照料费 + 真鱼邻里代管报价/动态耗时/超时退款/接单完工领钱
  ok   手动浇完水喂完食后待干活数量精确为 0
  ok   当天活已干完再雇照料工 0 元不扣费
  ok   次日本人干完活后再触发追补仍 0 元不扣工钱
  ok   有熟菜待收时同日升 full 仅补 8 元差价并完成收割
  ok   邻里代管单价恒低于系统自动价（care<=9, full<=15）
  ok   邻里耗时随动植物数量递增并封顶 90 分钟
  ok   parseErrandMinutes 能精确还原委托名称中的分钟数
  ok   发邻里委托先托管预扣对应工钱
  ok   6 小时等待期内不走自动照料重复扣费
  ok   超过 6 小时无人接单自动原路退还预扣工钱
  ok   退预扣后自动回落系统照料完成当日浇水喂食
  ok   退款与自动兜底后资金账和农活结果分毫不差
  ok   街坊真鱼完工实得全额零花钱且不占今日正式打工额度
  ok   CompletedTask 记录领钱完工供账本入账

459 通过 / 0 失败 
✔ test\smoke.mjs (1161.1827ms)
✔ 复现 11-19→11-20 死局：小幅回补后二次归零当天不重复，跨日后首跳重新推送且当日不再重复 (98.8653ms)
✔ notify=always 时持续见底仍受每日一次约束，不每跳刷屏 (59.3604ms)
✔ 睡着时持续见底不推送，醒来后首跳立即补推 (51.7694ms)
✔ 持续危急（< 15 且 > 0）跨日后同样补发一次 crit 提醒 (41.9135ms)
✔ 在外旅途（staying）触发社交提醒时推荐 chat/meet，不提家里早市/滨河 (32.5279ms)
✔ 二期收尾：journey-public.json 四格对齐与 day/wants/relation 三独立页签（只画事实不打分） (101.0598ms)
✔ 三期成长与 G 类轻载具闭环：life_learn 培训/购车、装备门槛、五档完成度与 shift 结算 (4.4829ms)
✔ 三期节气时间轴 + 梦境切片 + 深夜静谧态 (3.1864ms)
✔ 三期服务端多值容灾与 L2 报到/黑板报/带 uid 下单全链路 (186.2909ms)
✔ 1.3 & 1.4 & 时区：晨集番茄鸡蛋面触发鲜蔬/夜晚豆干不触发/记忆不混摊主名/面板用本地时区 (62.2816ms)
✔ 街道分配与迁移：多鱼按 uid 均匀分布到四条街，不再全挤南滨河路；旧城街道「春熙路」启动自愈重分并重新报到 (92.0643ms)
✔ 旅途上做的事绝不显示成「在家里」：经 StateStore 保存再读档完成结算仍保持旅途场景 (5.1538ms)
✔ 同城换街搬家（life_move 与面板）、服务器自定义街道档案同步、属性增益/减益实测生效 (118.9274ms)
✔ recentVisits 连续 8 天只计数近 7 天，relation 面板修复 [object Object] 并展示在售摊位 (2.1038ms)
✔ 鱼市街摆摊自定义 effects 与买摊叠加五维/见识/体质/邻里社交及好心情 + 状态/黑板报直接曝光摊位 (122.6856ms)
✔ 审查回归：睡眠回精不再与 streetDecay 抵消，精力 +15%/+5% 街道显著高于无加成与 -10% 街道 (0.7405ms)
✔ 审查回归：DEFAULT_STREET_PROFILES 结构完整（8 街含正宁路与体质加成）且与服务端 worker.js 一致（不漂移） (1.4436ms)
✔ 街道体质双边倍率：fit 加成同时作用于锻炼收益与日常退化，且打工按开工街道快照防切街套利 (1.5229ms)
✔ 审查回归：panelSnapshot().journey 与面板代码透出游轮舱位（seatId / seat / seatMult） (29.1835ms)
✔ 审查回归：启动首次 /town/stalls 失败不锁死 15 分钟冷却，打开 relation 面板当场补拉在售摊位 (63.2007ms)
✔ 二期（P2）：broadcastLife 透出驾照 certs 且 statusText / envPromptVars 准确渲染三种慢旅行在途状态 (62.3111ms)
✔ 经济闭环与 UI（P2.5）：种菜进储物篮 → 五赛道扣本摆摊 → 跨鱼买菜再加工 → 成交真入账与 market 面板 (197.3688ms)
✔ 1.4.2 端到端闭环：雇主发邻里农牧委托 → 街坊真鱼接单挣钱不扣本钱 → 雇主查 deals 免费代管绝不重复进账 (177.8612ms)
✔ 1.4.2 面板自动化回归：无头 DOM 桩挂载全部 7 个页签无异常渲染 (85.9272ms)
✔ 面板折叠栏在刷新重绘后保持展开状态并同步提示文案 (95.2585ms)
✔ 1.5.1 省略 id 一次浇完多块菜/喂完多栏动物 + 傍晚 farm:care:pm 兜底提醒与 life.day 农牧待办提示 (44.2851ms)
✔ 1.4.3 鱼市街邻里代管接单修复：带 id: 前缀/全角括号/短前缀/最短单/双入口/防落早市/专用报错/同名鱼可见性 (77.854ms)
✔ 旅行反哺情绪去重：连续多顿旅途正餐只留最新一条，老存档已攒重复胶囊读档自动合并 (0.8597ms)
✔ 1.4.5 在家醒着产蛋/熟货主动提醒（life.farm + life.who）、旅途/睡眠静默、收取清零与面板浇水文案消歧 (136.1124ms)
✔ 1.5.1 省略 id 一次浇完多块菜/喂完多栏动物 + 傍晚 farm:care:pm 兜底提醒与 life.day 农牧待办提示 (45.5379ms)
✔ 好/坏心情明确作用于五维衰减、读书、锻炼、考证概率与状态/面板透出 (0.919ms)
✔ 她惦记的自动记账（买家伙/考证/搬家遇阻写入与办成消除）+ 跨扩展读取 journey 心愿渲染进面板 (30.1896ms)
✔ 30 个职业无鱼类禁忌词，熟练度涨薪(1.0x→1.5x)、四档产出品质与 5 页职业工作台/每日照料闭环 (65.2687ms)
✔ 复审 P0/P1/P2 全项回归：照料点击不报错、混合心情对齐、离线过劳无幻觉通知、多病照料一致、全外出门禁与做砸/心愿边界 (71.7381ms)
✔ 1.7.0 全新特性：医疗系与看病、30天证书核验/25天预警、15项新Buff、高德天气直连与总服一键填入 (117.9867ms)
✔ 审核 P0/P1/P2 修复回归：防无证穿门、老档宽限、ctx.secret 复用、sick_recovery_mult 时长切片与 Buff 多出口对齐 (67.0973ms)
✔ 面板快照带 stallBooth，两个付费档都在（按钮才有东西可渲染） (90.4693ms)
✔ 租了 prime，面板读到的是 prime/6 格，不是恒定的 free/3 (35.198ms)
✔ 档位到期回落 free（既有口径，别被这次改动带偏） (37.3115ms)
✔ 能退回免费档：不扣钱、留一句话、档位立刻降到 3 格（2026-12-06 Mr.Q） (33.6174ms)
✔ 帮她摆摊：未连鱼市街时走单机统一收购（按成本+20%净利直接成交），高门槛商品仍拦截 (64.1738ms)
✔ 睡着也能把货挂上摊：上架是远程挂单，不是站桩 (80.7921ms)
✔ Hub 不可达时保留真实主城，不换成内置兰州（否则就是「兰州 + 望京」） (819.5699ms)
✔ 冷启动就没有真实城时，用 state 记下的城名撑住，而不是假装兰州 (551.5983ms)
✔ 1. hubListMyStalls：全服前 40 条里没有我时，用本城大页兜底找齐（本城装得下 → complete=true） (18.0544ms)
✔ 2. hubListMyStalls：本城页也被截断时再拉全服大页，仍找得到且 complete=false (5.4341ms)
✔ 3. 缓存合并：截断且这页没我 → 保留上一轮未过期的自己摊位，绝不清空成 0/3 (47.3975ms)
✔ 4. 缓存合并：专用查询找到的摊位即便不在全服那一页，也要进 myStalls (23.0438ms)
✔ 5. life_stall(action="list") 端到端：自己的摊位排在全服第 41 名之后也要报出来 (45.1431ms)
✔ 6. Hub 支持 mine=1 时走服务端直取：一次请求、complete=true、mode=server (0.4209ms)
✔ 7. Hub 忽略 mine=1 时自动退回兜底，并记住「这个 Hub 不支持」不再白问 (2.0379ms)
✔ Token 预算守门：默认配置门限、开关正反态、面板解耦与全量查询回执 (146.3048ms)
▶ UiSnapshotV2 与芦花塘手账风 5 主导航可扩展界面
  ✔ 5 主导航、Design Tokens、双账户顶栏、通用弹窗、4/5 期插件插槽与只读红线全检 (348.3619ms)
  ✔ 一期庄园扩展开关已移出配置页，在「扩展 → 官方生态包」卡片热切换并持久化 (109.6799ms)
✔ UiSnapshotV2 与芦花塘手账风 5 主导航可扩展界面 (458.7862ms)
▶ life Batch 3：Gemini 原生出图 / 市集下架与高级摊位 / 串门 / 主动开口
  ✔ Gemini 原生协议解析、发图、参考图与无水印判断 (14.6555ms)
  ✔ 高级收费摊位租用、续期、过期回退免费 3 格与下架拦截 72h 自动收购 (1.9519ms)
  ✔ 串门（applyVisitNeighbor）：带伴手礼 45 分钟定时活动、结算加成与每日 2 次上限 (4.7068ms)
  ✔ 串门重算心情时保留家具称号与展柜加成（不把 +N 心情顺手清掉） (0.5021ms)
  ✔ 活动与打工完成后主动开口（life.activity_done / life.work_done），关闭 speakOnDone 时静默 (69.0973ms)
  ✔ 航空飞行职业线（小飞机驾驶员/民航飞行员/战斗机驾驶员）：执照门禁、高薪结算与纪念产出 (1.1414ms)
  ✔ 鱼市街断联时租用高级摊位必须拦下且零扣款，老服连通时支持透传 boothTier 与远端下架 (597.5936ms)
✔ life Batch 3：Gemini 原生出图 / 市集下架与高级摊位 / 串门 / 主动开口 (690.9672ms)
✔ 2.1.11-1：不同好心情（惬意舒展/心静专注/干劲满满/心情明快）带来差异化加成与状态影响 (8.7369ms)
✔ 2.1.11-2：研修班与技能培训班上课改为限时进度条，不再瞬间完成，支持下课结算与中途取消 (2.3962ms)
✔ 2.1.11-3：life 默认天气模式（auto 无 Key）像 journey 一样接入 Open-Meteo，高德失败时自动回退 Open-Meteo (65.001ms)
✔ 2.1.11-4：panel-2.1.11.js 准确区分不同好/坏心情前缀（修复旧 kind 错判）并渲染城内通勤进度条 (23.816ms)
✔ 2.1.11-5：鸡蛋摊绝不误扣白菜 + 考证精力不足取消退回报名费 + 日记开关热控 (40.5687ms)
✔ 1. 迁居北京后 journey 在北京停驻不误判外地旅居，可正常在家写生活日记与考证 (74.2553ms)
✔ 2. 生图上下文零 [object Object]、支持 life_photo.scene 注入及 entry.id 精准匹配 (53.4872ms)
✔ 3. diaryEnabled=false 不误杀工作/账本/上课，有证后可自由切换职业 (62.2646ms)
✔ 4. 跨扩展 life-spend 支持 kind=refund 按历史实付比例原路退回并记入收入流水 (67.9384ms)
✔ 5. normalizeCityName 与 staleSec>1800 断更保护边界一致性 (19.1793ms)
✔ 1. 相册快照元数据瘦身 + photoPreview 按需读图 + 面板兼容与分页 (185.9202ms)
✔ 2. 白天离线 >=4h 五维地板 30 保护且不误补整夜睡眠精力 (29.238ms)
✔ 3. 满腹禁食 + 用餐满 100 提前收尾 + 高五维打断琐事无负面情绪 (2.2038ms)
✔ 4. 鲸联券主面板晴雨表 + 全服流通文案 + 顶栏与账本内联 SVG 展示 (10.2827ms)
✔ 5. 信箱 UI 优化：默认最新在上 + 排序切换 + 跳到最新 (44.8965ms)
✔ Bug #1：做饭/工作台/农牧/活动/打工均刷新并累积对应六大学识（不再空转生疏） (9.092ms)
✔ Bug #3：垫本工作办砸时生成 0 元 work_smash 流水、沮丧心情条、公告、记忆与事件说明 (64.2699ms)
✔ Bug #4：72h 宽限期后严格每 48h 扣 1 点（不再每分钟扣至清零），且 0 点未分配不标红警 (1.2503ms)
✔ Bug #5：Hub 忽略 total 截断时不误报 complete=true，错位时排除跑腿与过期摊，409 触发强刷自述 (38.7933ms)
✔ Bug #6：sleepPrefix 配置开关（默认 true 带睡眠前缀；关闭 false 全链路剥离前缀与硬规则） (93.8405ms)
✔ v2.2.3 #1：ENV_PROMPT 里不许再写死前缀模板，只留按开关渲染的变量 (0.5494ms)
✔ v2.2.3 #2：开关开着——前缀在变量、状态、life_status 里都齐 (77.6152ms)
✔ v2.2.3 #3：开关关掉——变量/状态/life_status/拒绝语里一个字都不许露 (31.6089ms)
✔ v2.2.4 #1：单机 20% 净利直卖、cost 计算、防二次回购与联机 72h 同公式统一收购 (60.9305ms)
✔ v2.2.4 #2：工坊市场卡片支持停用/启用与两步确认卸载 (242.9491ms)
✔ v2.2.4 #3 & #4：成品品质标签、悬停明细浮层、下拉栏/点击一键填入与单机卖出按钮 (66.5876ms)
✔ v2.2.4 #5：房租按本地自然日整日结算，拒绝高频碎扣，且更新每日欠租提示 (4.7573ms)
✔ v2.2.4 #6：区分 exhausted 与 overwork、旅途用酒店措辞、深夜耗尽自动入睡回精 (30.2932ms)
✔ v2.2.4 #7：审计 P0/P1/P2 回归（单机防刷限额、特产20%净利含本钱、recipes.dishes、租约锚点、成品ID隔离与悬停清理） (55.5544ms)
✔ 1. buildCareerOverview：56 件工坊手作 effectSummary 不得被主菜预览覆写 (4.9778ms)
✔ 2. 主菜三档真实生效：gloomResist、旅途 30% 衰减上限（夜间叠加主菜）、feast 不提前收尾 (5.2632ms)
✔ 3. DLC 冬眠零日租、72h 重开平移动物/地块时间、别墅/公共/租约 source 隔离与面板解约 (66.8568ms)
✔ 4. 33 道 DLC 菜系菜进食与小店消费命中真实 cuisineId，cook(store) 钱不够不扣食材 (1.6046ms)
✔ 5. 5 组收口工具参数对齐、sell_npc 先检不吞货、与 broadcastLife 穿搭时间戳稳定 (39.6745ms)
✔ 6. shop.order_created 收件箱同步 ACK 并推动成交播报 (29.5355ms)
✔ 1. life_growth allocate_knowledge 六大领域中英文解析、拒斥误用并暴露剩余点数与状态 (46.5089ms)
✔ 2. 5 类商品效果摘要与面板新 UI 结构（独立小店子标签 / 无自由商品名输入框 / 效果预览 / 两步退租） (23.1595ms)
✖ 3. 饮品店优先消耗作品仓现货（0 自有现金/0 精力、下架归还作品仓），缺现货再现制扣钱与精力，买家生效 Buff (1.6536ms)
✖ 4. Live House 驻唱完整跨仓链路：自唱/招募应征/取消退托管/买票分账与双收件箱 ACK (0.8303ms)
✔ 两个包共用 dataDir，缓存文件是两份 (2.7795ms)
✔ 两个包各自的缓存互不覆盖 (2.2504ms)
✔ 办到了就能划掉：按全名 (1.2892ms)
✔ 按 id、按片段也能划掉（她不会背 id） (0.1251ms)
✔ 划掉要留一句话：办成的事不能无声消失 (0.1235ms)
✔ 匹配不到：一条都不动，把清单报回去 (0.0962ms)
✔ 空清单：说清楚是空的，不报错 (0.077ms)
✔ 街道属性同步回归：管理页改完 /town/info 后无需重启，now 面板拉取与断网保护均正确 (2097.4793ms)
✔ 外部天气映射、配置校验与 fetchExternalWeather 边界 (4.9998ms)
✔ 外部天气端到端：真城名查询、小雨做饭心情、10 分钟缓存、builtin 零请求、external 失联兜底红灯与双实例隔离 (149.7451ms)
node:path:513
      validateString(arg, 'path');
      ^

TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string. Received undefined
    at join (node:path:513:7)
    at load (C:\Users\Administrator\WorkBuddy\2026-11-15-00-17-02\coopani-world-life\test\whale-integration.mjs:13:43)
    at <anonymous> (C:\Users\Administrator\WorkBuddy\2026-11-15-00-17-02\coopani-world-life\test\whale-integration.mjs:14:29)
    at ModuleJob.run (node:internal/modules/esm/module_job:569:25)
    at async node:internal/modules/esm/loader:650:26
    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:105:5) {
  code: 'ERR_INVALID_ARG_TYPE'
}

Node.js v26.13.1
✖ test\whale-integration.mjs (151.2546ms)
✔ 场景、静默、全满与单槽剩余一小时边界 (1.2982ms)
✔ 4h 间隔、两次忽略今日停、跨日第三次退避 12h、成交复位和每天至多三张 (0.2348ms)
✔ 橱窗只取卡片字段，长名保留可用编号且满足项目 Token 预算 (1.0712ms)
✔ 卖家按城合批，重扫不重复，回收回执单列，周报按上海周一 (0.4834ms)
✔ 居家、旅途日记合用每日两条额度，过日重新计数 (0.1422ms)
✔ 损坏的鲸联储存档按字段隔离，旧请求重读不丢订单或注入非白名单字段 (2.1238ms)
✔ 整批鲸价按当前费率、牌价、份数计算，保本向上取整 (0.0833ms)
✔ findJob：名字后面带括号说明也要命中（读者原串） (0.8138ms)
✔ findJob：没有这条岗仍然是 null，不许硬凑一个出来 (0.1127ms)
✔ applyWork：带括号说明的名字按岗位定价，不落兜底 (2.0662ms)
✔ applyWork：确实没这条岗时保留临时零工，但必须自报 unknownJob (0.1635ms)
✔ applyWork：不填名字的顺手零工不算 unknownJob (0.1153ms)
✔ 发传单是本地零工 —— 在家就该接得到 (2.5318ms)
✔ 在家接「外地短活」：理由说「这份活在外地」，不许说成「她不在家」 (0.2601ms)
✔ 在外地接「本地活」：理由指向「这份活在家那头」 (0.198ms)
✔ 在家能接的活必须占多数 —— 别把一批活顺手改成外地短活 (0.2444ms)
▶ 七大职业工坊 56 项产出、统一 Buff/心情引擎、出工复用与 UI 提示
  ✔ 7 座工坊严格各 8 项 = 56 项，零重复 ID、全部挂 effect 且零无脑回精力 (0.8777ms)
  ✔ 同互斥键覆盖不叠加、最多生效 4 槽工坊 Buff、离线过期自动清理与合并家具硬上限钳制 (7.3947ms)
  ✔ 在途严禁动用实体工坊，但可用 life_item_use 享用便携成品，兼顾出工副产复用与新赛道摆摊 (157.3347ms)
✔ 七大职业工坊 56 项产出、统一 Buff/心情引擎、出工复用与 UI 提示 (166.2302ms)
✔ mode="use" 当场喝完：精力 34 → 43，回执里明写回精 (2.656ms)
✔ 4h 冷却内再喝：不加精力，但必须说清是在冷却 (0.6408ms)
✔ 本班已经喝过一次：第二次只享心情与 Buff，并说明原因 (0.1281ms)
✔ 1. 安全与物理白名单：脚本文件、路径穿越、符号链接与超大图片整包拒载 (13.8915ms)
✔ 2. 五类 Schema 平衡护栏：超价折算、零成本拦截、零水产红线、全屋上限与禁改内置城 (2.3808ms)
✔ 3. CLI 一致性：verify-pack.mjs 对示范包退出码 0，对恶意包退出码 1 (213.7005ms)
✔ 4. 原子安装、本地自制包保护与在线工坊 SHA-256 校验 (46.6513ms)
✔ 5. 运行时融合、双账户 ownCash 锁定、零坏档降级与 +0 Token 回归 (211.2238ms)
✔ 6. 面板 UI 稳态与无「芦花塘」/零遥控按钮审计 (129.8448ms)
✔ 7. 二审 P0/P1/P2 回归：内置 101 职业完整结算、安全边界、经济护栏与状态归档 (85.4921ms)
ℹ tests 325
ℹ suites 4
ℹ pass 321
ℹ fail 3
ℹ cancelled 0
ℹ skipped 1
ℹ todo 0
ℹ duration_ms 8580.6705

✖ failing tests:

test at test\v302-shop-knowledge.test.mjs:114:1
✖ 3. 饮品店优先消耗作品仓现货（0 自有现金/0 精力、下架归还作品仓），缺现货再现制扣钱与精力，买家生效 Buff (1.6536ms)
  AssertionError [ERR_ASSERTION]: 请设置 HUB_ROOT 指向 coopanion-hub 根目录
      at TestContext.<anonymous> (C:\Users\Administrator\WorkBuddy\2026-11-15-00-17-02\coopani-world-life\test\v302-shop-knowledge.test.mjs:124:10)
      at Test.runInAsyncScope (node:async_hooks:226:14)
      at Test.run (node:internal/test_runner/test:1402:25)
      at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
      at Test.postRun (node:internal/test_runner/test:1542:19)
      at Test.run (node:internal/test_runner/test:1467:12)
      at async Test.processPendingSubtests (node:internal/test_runner/test:974:7) {
    generatedMessage: false,
    code: 'ERR_ASSERTION',
    actual: undefined,
    expected: true,
    operator: '==',
    diff: 'simple'
  }

test at test\v302-shop-knowledge.test.mjs:250:1
✖ 4. Live House 驻唱完整跨仓链路：自唱/招募应征/取消退托管/买票分账与双收件箱 ACK (0.8303ms)
  AssertionError [ERR_ASSERTION]: 请设置 HUB_ROOT 指向 coopanion-hub 根目录
      at TestContext.<anonymous> (C:\Users\Administrator\WorkBuddy\2026-11-15-00-17-02\coopani-world-life\test\v302-shop-knowledge.test.mjs:260:10)
      at Test.runInAsyncScope (node:async_hooks:226:14)
      at Test.run (node:internal/test_runner/test:1402:25)
      at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
      at Test.postRun (node:internal/test_runner/test:1542:19)
      at Test.run (node:internal/test_runner/test:1467:12)
      at async Test.processPendingSubtests (node:internal/test_runner/test:974:7) {
    generatedMessage: false,
    code: 'ERR_ASSERTION',
    actual: undefined,
    expected: true,
    operator: '==',
    diff: 'simple'
  }

test at test\whale-integration.mjs:1:1
✖ test\whale-integration.mjs (151.2546ms)
  'test failed'

```

### 命令 1b（策划单验收线）：`npx tsx --test test/sleep-deprived-and-shop-copy.test.mjs test/harness-sync.test.mjs`
退出码 0；完整输出。

```text
✔ describe.json 与 world.tools() 单源对齐，且 life_work 查询清单与 JOBS/LOAD 一致 (34.8634ms)
✔ describe.json 与 envPromptVars 不含第三人称，life-public 含 libraryDir，life.now 无动态分钟 (28.3087ms)
✔ L1/L8/L9：life.state 清理后不复活且广播失败诚实抛错，life.diary 清理双目录，life.library 名实一致 (69.6515ms)
✔ L2/L3/L4/L5/L6：render 零副作用与 onEventsSettled 提交、handoff 纯只读、settleBeforeTool 不吞病愈/生病 (44.161ms)
✔ 第三轮复审（L2/L4/L11/L12/L13/L14/L15/L16）：重试发件箱、睡眠严重级别、applyAct透传、原子回滚与落盘告警 (85.5912ms)
✔ 第四轮 L11/L12：accepted→discarded 恢复原 outbox/严重级别，下轮恰补一次且旧回执不串账 (36.5141ms)
✔ 第四轮 L17：life.day 跨日乱序不消费新日额度，旧宿主成功即结清闩锁 (58.9093ms)
✔ 第四轮 L18：两个并发 settleBeforeTool 共享单飞，同一病愈只接受一次 (21.9888ms)
✔ 第四轮 L19：clear 使在途 AdvanceResult 失效，恢复后不得保存、广播或提交到新状态 (21.2351ms)
✔ 第四轮 L16：stop() 保存失败保留内存与宿主句柄并抛错，重试可补存 (16.3599ms)
✔ 第四轮 L14：公开快照失败后的回滚写失败以 AggregateError 明示，内存仍可恢复 (18.3472ms)
✔ 第四轮 L20：工具与面板策略写入遇广播故障均回滚，恢复后严格成功 (38.0173ms)
✔ 第四轮 L21：双目录日记删除中途失败会回滚，缓存 finally 失效，重试可全部清理 (26.1125ms)
✔ 第五轮投递：旧宿主 pushEvent 成功后假定 delivered，notice/crossed/goal 不永久阻塞也不重发 (18.6875ms)
✔ 第五轮投递：现代 life.goal 仅 delivered 写 nagged，discarded 与迟到回执不提交 (18.7454ms)
✔ 第五轮代次：settleFlight 等待者与发起者在 clear 后都拒绝旧结算 (21.9ms)
✔ 第五轮代次：life_buy 在 stalls/buy 两个外部 await 中 clear 都不扣新档、不写账不 save (51.563ms)
✔ 第五轮投递：两个实例同序号回执不串，attempt id 跨实例唯一 (31.7992ms)
✔ 第六轮投递：life.day 已 render 后不按短 TTL 重发，discard 隔离旧回执且 delivered 只提交一次 (35.8297ms)
✔ 第六轮投递：life.day 隐藏无 render 按排队租约恢复，null/异常立即清理 (36.1715ms)
✔ 面板缓存三同步：package.json 版本号、cortico.webUiClient 与 web/panel-<version>.js 文件一一对应且真实存在 (0.3237ms)
✔ 测试网络硬哨兵：除 npm 版本探测与默认 Open-Meteo 天气外没有任何未打桩 URL (0.0945ms)
✔ 判据1：熬夜窗 20% / 白天 10% 概率分流（固定 RNG），健康返回 null (5.8273ms)
✔ 判据2：4h 持久化冷却 + 睡眠期禁掷 + 连熬升级 50% (5.7864ms)
✔ 判据3：逐分钟推进睡满整觉自愈（防 sleepHours 陷阱）+ 主动 wake 两种时长 (16.2034ms)
✔ 判据4：0.85 收益倍率、心情专注降/疲惫升、通知不含闭门话术 (18.6455ms)
✔ 判据5：农副铺文案清晰化，买 3 份入篮 6 份且社交只加一次 +4 (1.8071ms)
ℹ tests 27
ℹ suites 0
ℹ pass 27
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 908.9837

```

### 命令 2：`node --check web/panel-3.0.3.js`
退出码 0；stdout/stderr 均为空（无输出即语法通过）。

```text

```

### 命令 3a（策划单字面命令）：`npx tsx scripts/verify-pack.mjs`
退出码 1；CLI 设计上必须带 pack 参数，完整输出。

```text
用法：node scripts/verify-pack.mjs <packDirOrZip> [--json] [--expected-mod-id <id>]

```

### 命令 3b（补齐示范包参数）：`npx tsx scripts/verify-pack.mjs examples/sample_chengdu_pack --json`
退出码 0；完整输出。

```text
{
  "status": "ok",
  "modId": "sample_chengdu_pack",
  "manifest": {
    "schemaVersion": 2,
    "modId": "sample_chengdu_pack",
    "name": "锦城茶馆风物包",
    "version": "1.0.0",
    "author": "fateSSD",
    "description": "新增成都主城风物、茶馆相关职业、川味私房菜、竹编家具与手记照片。",
    "minCoreVersion": "2.1.13",
    "tags": [
      "city",
      "job",
      "recipe",
      "furniture",
      "photo"
    ],
    "tokenImpact": 0
  },
  "summary": {
    "cities": 1,
    "jobs": 2,
    "recipes": 2,
    "furniture": 2,
    "photos": 1,
    "tokenImpact": 0
  },
  "fileCount": 6,
  "sizeBytes": 6038,
  "sha256": "62c7b721801b6886cecab6c9886546ff5ca9d7156edb9d0e2f1ea78e3fbf4c44",
  "warnings": [],
  "errors": []
}

```
