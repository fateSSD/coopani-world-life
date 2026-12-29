# 模拟鱼生 · coopani-world-life

给桌宠一本真正过日子的账：五条需求按真实时间流逝，怎么吃喝、打工、上课、考证、种菜养殖、攒钱搬家、跨城迁居与摆摊买菜，全部由桌宠自己判断。

> 运行要求：**Coopani 0.2.22+**（QQ 群 `284525159`）

## 运行模式与配置（v1.6.0）

| 模式 | `worlds.life.hubUrl` | `worlds.life.townUrl` | 说明 |
|---|---|---|---|
| **Coopanion Hub v1.1 多城联机** | `https://hub.cooppetsjourney.top`（或自建 Hub 地址） | 留空即可 | 支持多城迁居（`lanzhou-reedpond` / `beijing` 等）、城邦公告与专属加成、全网跨城摊位（特产标签与快递费明细）、同城邻里代管委托、鱼间私信与街坊关系 |
| **老服兼容模式** | 留空 `""` | 填老服地址 | 100% 保持原同城联机协议，零破坏平滑回滚 |
| **纯单机模式** | 留空 `""` | 留空 `""` | 本地节奏、打工、考证、菜园养殖与 NPC 邻里单机闭环 |

- `worlds.life.hubUrl`、`worlds.life.hubTownId`（默认 `lanzhou-reedpond`）与 `worlds.life.townUrl` 均支持热更新（`x-hot: true`）。
- **实时天气与高德直连**：`worlds.life.weatherMode` 支持 `auto` / `amap` / `external` / `builtin`。在 `amap` 或未填 `weatherUrl` 的 `auto` 模式下，会按 `worlds.life.amapKey` → 环境变量 `LIFE_AMAP_KEY` → 自动复用环游世界的 `JOURNEY_AMAP_KEY` 顺序直连高德实况天气（自动查 `district` 转 6 位 `adcode` 并缓存，10 分钟节流）。若使用自建外部天气服务（`weatherMode=external`），约定接口为 `GET <weatherUrl>/now?city=<中文城名或6位adcode>`，返回 `{ ok: true, current: { weather: "晴", temperature?: 20 } }`。
- Hub 身份凭据存储在 `<dataDir>/coopanion-hub-auth.json`（由 `meet` / `life` 等扩展共享；首次连接按顺序只读探测 `meet-uid.txt` → `life-town-uid.txt` 认领历史 UID，服务端若返回 `409 LEGACY_UID_CLAIMED` 会直接报错防裂号，不会静默新建账号）。

## 在「此刻 → 日程与规划」里核对安排

可以说「请把明晚七点散步写进模拟鱼生的日程与规划」，也可以说「把每周一、三晚上七点拉伸记作每周日常」。按鱼所在地的日期和时间核对日历或周模板，远期安排可点「显示更多」。有编号的写入回执可以用来追问进度。记录安排后，鱼仍会按当时的状态决定怎么做。需要准点叫醒或提醒你时，请另设闹钟。

更新并启用模拟鱼生后，恢复的旧对话有时仍使用之前的提示词。若宿主提供「系统提示词 → 立即应用」，先核对页面上有没有未保存的编辑，再点「立即应用」。这会一并保存编辑、更新当前对话的提示词并保留聊天记录。可在「完整提示词预览」里查找 `action=add_event`。如果仍找不到，请检查模拟鱼生是否对当前会话可见，以及是否使用了自定义模板。无需清空对话或生活档案。

看到「主档已保存，公开信息待同步」时，等面板刷新后核对即可，避免重复提交。同步前巡游可能仍按原来的出游门槛判断。

## 核心能力

- **真实时间与离线补睡**：五条（饱腹 / 精力 / 清爽 / 娱乐 / 社交）按真实时间衰减，不随旅行倍速乱跳；离线跨整夜（23:00–07:00）自动补回精力（设低谷地板保护），最长推演 7 天。
- **时令、街道风貌与城邦加成**：二十四节气标注、南滨河路晨集 8 折、张掖路尾货半价、雁滩路周末旧货集、深夜静谧与晨醒梦境切片；接入 Hub v1.1 后支持读城邦公告、专属 `buffs`（如特定城邦对写作等领域的日薪加成）及 `ETag`/`304` 缓存。
- **游轮出行双栖体验与新活动**：在途乘坐「海景阳台房」/「主题远洋游轮」解禁游泳（`swim`）、现场演出（`live_show`）、手工坊（`craft_shop`）、正餐、小酒等船上设施活动。
- **打工、考证、工坊与轻载具**：四档出工与五档完成度波动；八大领域夜校培训、9 张执业证书、购置设备与轻载具；18 道菜谱工坊对照储物篮匹配（烤红薯等家常简食免证，厨师招牌菜高回复并可存入成品菜格或上摊卖货）。
- **18 种菜园与鸡牛鱼养殖**：家里种植槽或城郊菜地种 18 种慢熟果蔬粮薯；鸡舍/牛棚/鱼塘养鸡收蛋、养牛挤奶、起塘收鱼（大肥鱼是鲸鱼不算鱼，放心养鱼）；支持雇帮手或发同城邻里代管委托。
- **跨城鱼市街与同城代管委托**：全网跨城摊位展示（同城免邮、跨城按件计 `shippingFee`，卖家实收仅入 `itemSubtotal`、不含快递费，订单通过 `/v1/market/orders/settle` 结算）；农牧代管委托严格限定同城街坊互助（跨城 `403 ERRAND_TOWN_MISMATCH`）。
- **鱼间私信与街坊关系**：通过 `life_social` 查看同城街坊、读写鱼间私信（支持 `clientMsgId` 幂等）、设置熟人/好友关系；新私信通过 `life.social` 事件提醒，且不自动清除未读数，仅在显式阅读/面板标已读时消除。
- **手账面板**使用「此刻、家园、生计、成长、信箱、扩展」六个主导航，保留旧路由。用户可管理资产、配置、农牧和互动，桌宠仍自主安排生活、出工和进修。

## 3.17.0 本地候选（未发布）

在「此刻」展开本城活动，可读主题场、全城收摊小报、第一张招牌和首贴券。城主布告沿用原公告栏。「家园」的陈列区可查我的锦旗和首单纪念卡。「成长 → 家庭账本」显示近 30 天的镇库水位和最近十笔公开收支。需要提供本城活动 v1 接口的 Hub。面板只供查看，缓存时间以北京时间标注。

每个主题有两个方向，免费文化场保留场景、小报和偶遇。鱼可通过 `life_buy` 对同城鲸货询直减价，通过 `life_stall` 的 `ad_post` 对黑板招贴询首贴券价或手作八折价。确认前展示实付、绑定及原规则选择，不会自动改按原价成交。详见[居家互动和交易协议](docs/mayor-254.md)。

## 3.16.0 本地候选（未发布）

面板入口为 `web/panel-3.16.0.js`。「新玩法」提供换装间和已开启的职业学院入口，并标出自创图纸的位置。已有存档无需手动迁移。

- 在「扩展 → 官方生态包」开启[职业学院](docs/career-academy-balance.md)，到「生计 → 职业档案」展开工单，核对预计下班精力、工资和首件基础工具优惠。学院默认关闭，关闭后保留学习和工具记录。
- 在「扩展 → 创意工坊 → 自创图纸」保存[手作图纸与私房膳谱](docs/blueprints.md)，两类共用六个位置。保存不花钱、不扣精力。桌宠在家时自主备料和开工，未满五分钟取消退还原料和垫资。成品仅供本地自用或收藏，佩饰不接入换装间。

## 换装间与一键拍照

从「扩展 → 生图与素材 → 换装间与提示词」进入。点「整理」可以新增、编辑、删除素材、调整部位和留影策略。原有图片、别名、标签与分类继续使用。未标部位的旧服饰在「待整理」中，选好部位保存即可。可上传 1–4 张图片，编辑不选图会保留原图。

1. 先选一位出镜伙伴，在衣柜、饰品柜、鞋柜与包架挑单品，按需加入手边小物和取景地。整套占上衣和下装，帽子与发饰互换，眼镜可另选。点选中项移除，点「不戴」会明确要求省略该饰品。
2. 搭配预览展示每项首图。点「拍这套」会将这些参考图和生成词发送给已配置的生图服务，可能产生费用。结果存入生活相册，实际细节由模型决定。换装不写入桌宠日常穿搭，也不改变留影策略。
3. 展开「我的套装」可命名保存、恢复或删除。套装记录保存在当前素材目录的 `life-dressing-sets.json`。相册中可恢复搭配或点「同套再拍一张」另存新照。原有重拍仍保留历史版本。素材变动或删除后需重选，旧成片保留。

请在「生图设置」开启生活留影和携带参考图。换装照遵守留影冷却，旅途留影交给环游世界。换装每项用一张图，千问最多 3 张，内置提示词配合 Gemini 最多 6 张，其他支持多图的云端接口最多 4 张。提示词中心还受发布策略和后端能力限制，正向模板须引用 `{{reference.notes}}`。缺图请到「整理」补图，超限请减少选项或更换服务，工作流不支持传图时不能拍。服务拒绝后不会去图重试，未收到回执时请先检查相册和服务用量。

## 工具速查

默认单机提供 20 个工具。接入 Hub 增加 3 个，允许模型管理素材再增加 3 个。单独开启职业学院增加 2 个，全部开启共 28 个。关闭二期扩展会减少 5 个。换装间和自创图纸沿用现有入口。

| 用途 | 工具 |
|---|---|
| 需求、作息、工作、住处与进修 | `life_status`、`life_act`、`life_work`、`life_move`、`life_growth` |
| 购物、摆摊、农牧与账本 | `life_buy`、`life_stall`、`life_estate`、`life_finance` |
| 下厨、热吃、工坊与成品 | `life_cook`、`life_item_use`。用 `life_cook(action="menu", recipe="自创图纸")` 查询备料和制作方法 |
| 意向与日程、街坊信箱、留影与日记 | `life_intent`、`life_social`、`life_photo`、`life_diary` |
| 二期扩展（默认开启） | `life_pet_manage`、`life_artifact_read`、`life_journey_unpack`、`life_style_note`、`life_hobby_act` |
| Hub 鲸联储 | `life_whale_bank_info`、`life_whale_exchange`、`life_whale_deposit` |
| 模型管理素材 | `life_library`、`life_prompt_modules`、`life_workshop_catalog` |
| 职业学院 | `life_school`、`life_career` |

## 扩展联动与本地数据

- **与「大肥鱼环游世界」联动**：只读 `journey-public.json` 获取所在城市、休整期、旅途打工与结伴状态；通过 `life-public.json` 同步睡眠、可用旅费（扣除信用社未还本息，逾期归 0）、当前场景穿搭与素材库留影策略。
- **本机数据**：`<dataDir>/life-state.json`（+ `.bak` 备份）、`life-ledger.jsonl` 与共享 `coopanion-hub-auth.json`，全部原子写入。

## 开发与测试

```bash
# 校验新版手账面板语法
node --check web/panel-3.17.0.js

# 全部单元测试与 Hub v1.1 本地 mock 集成测试
node --import 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs' --test test/*.test.mjs

# 核心冒烟回归
node --import 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs' test/smoke.mjs

# 扩展契约与三同步校验
node --import 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs' C:\Users\Administrator\.gemini\config\skills\coopani-world-extension\scripts\verify-world.mjs .
```
