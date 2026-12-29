# 本城活动与新人扶持 · Life 254

## 实施前核对

2026-12-29，专用分支 `fateSSD/mayor-life-254`，干净基线 `76ea51f9e1cb8f177067427ab73f7277f47d7239`，3.16.0 本地候选。仅在本工作区开发，原稿和其他工作区不变。Hub 的令牌、镇库表、税与任务调度由对应分支核实。

- 原案 §9 的公告已是 `src/notice-board.ts` 的 category / dedupeKey / body，7 日 10 条。V2 读取 message，需补正文映射。只在展示时合并城主来源，避免撤稿、换城污染原板。沿用六主导航、荣誉区及 `ledger_asset_extra` 只读槽。
- 实际存档入口为 `src/state.ts` 的 normalize。当地日取 herLocalMoment，原 isStrictlyAtHome 将 clockStale 归家，本城活动需单独校验新鲜度、原始 phase、旅途开关、城和身份。动态内容不进入 envPromptVars，ENV_PROMPT 只增 §7.1 一句。同步 describe 与 tools。
- 招贴已由 `life_stall(ad_post)` 给摊位或小店投放，三档全用 Hub 鲸价。鱼市街购买在 `life_buy`，既有鲸货、街坊手作、熟食等绑定继续生效。按实际批次与回执落货。账本独立使用 life-whale-ledger，零支付不虚记支出，存档与重放不依赖消息。
- Hub 定稿 /v1 协议。公开整板、本人权益分离，按城、宠、服隔离，过期与水位认服务端，动账带报价、幂等键和原交易标的。首贴券最高 5 鲸，与八折互斥，直减配额按鱼和活动实例。旧服、断线、过期、改价均不可自动原价成交。普通单保留原通路。
- 城主可提前 6 小时预约，一场进行、一场后续，计划开场间隔至少 168 小时，24 小时结束。文化场不扣费、不改经济规则。活动方向互斥，本地行为有对应场景，受益按日限次，消息只报事实，只有 delivered 记氛围额度。首单纪念须有本人服务端记录，不能交易。

### 和 Hub 约定的 v1

同城 `/v1/towns/:townId/` 下分别 GET public-board 和带本人 Bearer 的 mayor-me。读两份 version=1 全量快照，时间为 serverNowMs，账本含 deltaTotal、deltaEscrow，单位鲸，金额核到分。首单私人卡、首贴记录、券和每场余次仅取本人快照。小报只依据 Hub 真记录，不上传本地作品或行为。

POST mayor-quote 报 targetKind、targetId、qty、benefit、atHome，报价不冻结。原样确认 mayorQuote，分别走 /trade-mayor、/visit-mayor、/ads/campaigns-mayor。按 Idempotency-Key 或 clientRequestId 查 mayor-receipt，unknown 保留在途。商品原价不变，buyerTotal / totalWhale / feePaid 为实付，非零直减才新增补贴绑定，免单无支出。方向码 taste / regular、debut / exhibit、seasonal / table、stroll / reading。

## 验证计划

用隔离临时目录和合成数据跑 node:test、smoke、工具声明及 npm 离线打包检查，区分模拟 HTTP、真实回环接口和真实宿主。核验 MY-01 至 MY-18、单人赤字与百人城、城主离线、迁居与断更、睡眠与投递、断线重放、老档、旧端、零鲸、同品混批、四主题八方向。新版本面板用实际浏览器验证浅深色和窄宽视口，保留既有静态文件。
